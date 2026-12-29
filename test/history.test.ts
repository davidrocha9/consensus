import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, test } from "bun:test";
import { debateDir, labelPast, listPast, searchPast } from "../desktop/history.ts";
import { groupPast } from "../desktop/ui/view.ts";

const root = mkdtempSync(join(tmpdir(), "consensus-history-"));
afterAll(() => rmSync(root, { recursive: true }));
const save = (id: string, topic: string, text: string) => {
  mkdirSync(join(root, id));
  writeFileSync(join(root, id, "config.json"), JSON.stringify({ topic, agents: [{ id: "a", name: "Opus" }], files: [{ name: "plan.pdf", characters: 3 }] }));
  writeFileSync(join(root, id, "events.jsonl"), [
    { type: "message", agentId: "a", round: 0, text, position: "P" }, { type: "end", outcome: "consensus" },
  ].map((e) => JSON.stringify({ at: "2026-12-01T10:00:00Z", ...e })).join("\n"));
};
const [a, b] = ["2026-12-01T100000-nuclear", "2026-12-02T100000-tabs"];
save(a, "Energia nuclear?", "Primeiro ponto. ".repeat(10) + "A opção é cara demais para o país.");
save(b, "Tabs or spaces?", "Spaces are consistent.");
mkdirSync(join(root, "2026-12-03T100000-broken"));

test("search covers titles and contents, ignoring case and accents", async () => {
  assert.deepEqual(await searchPast("NUCLEAR", root), [{ id: a }]);
  const [hit] = await searchPast("opcao cara", root);
  assert.equal(hit!.id, a);
  assert.match(hit!.snippet!, /^….*opção é cara/);
  assert.deepEqual((await searchPast("tabs consistent", root)).map((m) => m.id), [b]);
  assert.equal((await searchPast("plan.pdf", root)).length, 2);
  assert.deepEqual(await searchPast("nuclear consistent", root), []);
  assert.deepEqual(await searchPast("  ", root), []);
});

test("labels combine, clear, and leave the debate itself alone", async () => {
  const before = readFileSync(join(root, a, "config.json"), "utf8");
  await labelPast(a, { title: " Power " }, root);
  await labelPast(a, { archived: true }, root);
  let past = (await listPast(root)).find((d) => d.id === a)!;
  assert.deepEqual([past.title, past.archived, past.topic, past.outcome], ["Power", true, "Energia nuclear?", "consensus"]);
  assert.deepEqual(await searchPast("power", root), [{ id: a }]);
  await labelPast(a, { title: "", archived: false }, root);
  past = (await listPast(root)).find((d) => d.id === a)!;
  assert.deepEqual([past.title, past.archived], [undefined, false]);
  assert.equal(readFileSync(join(root, a, "config.json"), "utf8"), before);
});

test("ids cannot reach outside the debates folder", () => {
  for (const id of ["", "..", ".", "../2026-x", "2026-/../..", "notes"]) assert.throws(() => debateDir(id, root), /Unknown/);
});

test("debates are grouped by pin, then by day", () => {
  const now = new Date(2026, 11, 29, 9).getTime();
  const at = (day: number, pinned = false) => ({ id: `${day}`, topic: "", at: new Date(2026, 11, day, 23).getTime(), pinned });
  assert.deepEqual(groupPast([at(29), at(28), at(24), at(2), at(1, true)], now).map((g) => [g.name, g.items.map((i) => i.id)]),
    [["Pinned", ["1"]], ["Today", ["29"]], ["Yesterday", ["28"]], ["Previous 7 days", ["24"]], ["Older", ["2"]]]);
});
