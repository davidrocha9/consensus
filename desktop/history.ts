import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DEBATES_DIR } from "../src/store.ts";
import type { Label, Match, Past, ShownConfig, Timed } from "./api.ts";

export function debateDir(id: string, root = DEBATES_DIR): string {
  if (!id || id !== basename(id) || !/^\d{4}-/.test(id)) throw new Error("Unknown debate");
  return join(root, id);
}

export async function openPast(id: string, root?: string): Promise<{ config: ShownConfig; events: Timed[] }> {
  const dir = debateDir(id, root);
  const config = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
  const log = await readFile(join(dir, "events.jsonl"), "utf8").catch(() => ""); // stopped before anything happened
  const events = log.split("\n").flatMap((line): Timed[] => {
    try {
      const { at, ...event } = JSON.parse(line);
      if (event.type === "message") event.lookups ??= []; // logs from before web access lack it
      return [{ at: Date.parse(at), event }];
    } catch {
      return []; // blank, or cut off by a crash
    }
  });
  return { config, events };
}

/** The user's own title, pin and archive state live beside the debate, which itself is never rewritten. */
async function readLabel(dir: string): Promise<Label> {
  try {
    const { title, pinned, archived } = JSON.parse(await readFile(join(dir, "label.json"), "utf8"));
    return { title: typeof title === "string" && title ? title : undefined, pinned: pinned === true, archived: archived === true };
  } catch {
    return {}; // never labelled
  }
}

export async function labelPast(id: string, change: Label, root?: string) {
  const dir = debateDir(id, root);
  const label = { ...(await readLabel(dir)), ...change };
  await writeFile(join(dir, "label.json"), JSON.stringify({ title: label.title?.trim().slice(0, 200) || undefined, pinned: label.pinned, archived: label.archived }));
}

interface Digest { stamp: string; past: Past; passages: string[] }
const digests = new Map<string, Digest>();

/** Reads a debate once, and again only after its log grows. */
async function digest(id: string, root?: string): Promise<Digest> {
  const dir = debateDir(id, root);
  const log = await stat(join(dir, "events.jsonl")).catch(() => undefined);
  const stamp = `${log?.size}-${log?.mtimeMs}`;
  const known = digests.get(dir);
  if (known?.stamp === stamp) return known;
  const { config, events } = await openPast(id, root);
  const end = events.findLast(({ event }) => event.type === "end")?.event;
  const [, day, h, m, s] = /^(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)/.exec(id) ?? [];
  const passages = events.flatMap(({ event }) =>
    event.type === "message" ? [event.position, event.text] : event.type === "check" ? [event.check.statement, event.check.open]
      : event.type === "report" || event.type === "comment" ? [event.text] : event.type === "end" ? [event.conclusion] : []);
  const fresh: Digest = {
    stamp,
    past: { id, topic: config.topic, at: Date.parse(`${day}T${h}:${m}:${s}Z`), outcome: end?.type === "end" ? end.outcome : undefined },
    passages: [config.topic, ...(config.files ?? []).map((f) => f.name), ...config.agents.map((a) => a.name), ...passages]
      .filter((p): p is string => Boolean(p)).map((p) => p.replace(/\s+/g, " ").normalize("NFC")),
  };
  digests.set(dir, fresh);
  return fresh;
}

async function readAll(root = DEBATES_DIR): Promise<{ past: Past; passages: string[] }[]> {
  const ids = (await readdir(root).catch(() => [])).filter((id) => /^\d{4}-/.test(id)).sort().reverse();
  const all = await Promise.all(ids.map(async (id) => {
    try {
      const { past, passages } = await digest(id, root);
      return [{ past: { ...past, ...(await readLabel(join(root, id))) }, passages }];
    } catch {
      return []; // not a readable debate
    }
  }));
  return all.flat();
}

export const listPast = async (root?: string): Promise<Past[]> => (await readAll(root)).map(({ past }) => past);

/** Ignores case and accents, so "nao" finds "não". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Debates containing every word, with the passage that shows it when the title does not. */
export async function searchPast(query: string, root?: string): Promise<Match[]> {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return (await readAll(root)).flatMap(({ past, passages }): Match[] => {
    const title = fold(`${past.title ?? ""} ${past.topic}`);
    if (words.every((w) => title.includes(w))) return [{ id: past.id }];
    const folded = passages.map(fold);
    if (!words.every((w) => title.includes(w) || folded.some((p) => p.includes(w)))) return [];
    const hits = folded.map((p) => words.filter((w) => p.includes(w)).length);
    const best = hits.indexOf(Math.max(...hits));
    const at = folded[best]!.indexOf(words.find((w) => folded[best]!.includes(w))!);
    const from = at < 30 ? 0 : passages[best]!.indexOf(" ", at - 25) + 1;
    return [{ id: past.id, snippet: `${from ? "…" : ""}${passages[best]!.slice(from, from + 110)}` }];
  });
}
