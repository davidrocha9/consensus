import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultEffort, LANGUAGES, MAX_AGENTS, MIN_AGENTS, ROUNDS, RULES, type SetupAgent } from "./options.ts";
import { clean } from "./text.ts";
import type { Model, Rule } from "./types.ts";

export const DATA_DIR = process.env.CONSENSUS_HOME || join(homedir(), ".consensus");
const LAST = join(DATA_DIR, "last-setup.json");

/** The lineup and settings remembered between debates, in both the terminal and the desktop app. */
export interface Setup {
  agents: SetupAgent[];
  language?: string;
  maxRounds: number;
  rule: Rule;
  web: boolean;
  /** Position of the moderator's agent in `agents`. */
  moderator: number;
}

export function loadSetup(): unknown {
  try {
    return JSON.parse(readFileSync(LAST, "utf8"));
  } catch {
    return undefined; // first run, or unreadable: use defaults
  }
}

export function saveSetup(setup: Setup) {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(LAST, JSON.stringify(setup, null, 2));
}

/** Keeps what is still valid, skipping anything the accounts no longer offer. */
export function restoreSetup(saved: any, models: Model[]): Partial<Setup> {
  const language = LANGUAGES.find((option) => option.value === saved?.language)?.value;
  if (!Array.isArray(saved?.agents)) return { language };
  const agents = saved.agents.slice(0, MAX_AGENTS).flatMap((a: any): SetupAgent[] => {
    const model = models.find((m) => m.provider === a?.provider && m.id === a?.model);
    if (!model) return [];
    const text = (v: unknown) => (typeof v === "string" && v ? clean(v) : undefined);
    return [{ provider: model.provider, model: model.id, effort: model.efforts.find((e) => e.id === a.effort)?.id ?? defaultEffort(model), persona: text(a.persona), name: text(a.name) }];
  });
  if (agents.length < MIN_AGENTS) return { language };
  return {
    language, agents,
    maxRounds: ROUNDS.includes(saved.maxRounds) ? saved.maxRounds : undefined,
    rule: RULES.find((r) => r.value === saved.rule)?.value,
    web: typeof saved.web === "boolean" ? saved.web : undefined,
    moderator: agents[saved.moderator] ? saved.moderator : undefined,
  };
}
