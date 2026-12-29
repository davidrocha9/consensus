import { test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import assert from "node:assert/strict";
import { Dashboard } from "../src/monitor.ts";
import { width } from "../src/text.ts";
import type { DebateConfig } from "../src/types.ts";

function setup(count = 3, show = false) {
  const config: DebateConfig = {
    topic: "A long topic 日本語 ".repeat(8), maxRounds: 0, rule: "unanimous", web: true, moderatorId: "a0",
    agents: Array.from({ length: count }, (_, i) => ({ id: `a${i}`, name: `Agent ${i}`, provider: "claude", model: "m" })),
  };
  const calls: string[] = [];
  const view = new Dashboard(config, show);
  view.attach({ calls: 1, paused: false, setPaused: (p) => calls.push(`pause ${p}`), finish: () => calls.push("finish"), stop: () => calls.push("stop") });
  const say = (round: number, id = "a0") =>
    view.handle({ type: "message", agentId: id, round, text: `text r${round} ${"word ".repeat(150)}`, position: `position r${round} ${id}`, revised: round > 0, lookups: ["https://example.com/" + "x".repeat(200)] });
  const check = (round: number) => {
    view.handle({ type: "check", round, check: { statement: `shared ${round}`, open: "Why?", agents: config.agents.map((a, i) => ({ agentId: a.id, agrees: i === 0, note: "note" })) } });
    view.handle({ type: "tally", round, accepted: 1, total: count, passed: false });
  };
  const screen = (columns = 120, rows = 50) => view.render(columns, rows).join("\n");
  const press = (...names: string[]) => names.forEach((name) => view.key({ name }));
  return { view, calls, say, check, screen, press };
}

test("each step replaces the last, and earlier steps can be revisited", () => {
  const t = setup();
  t.say(0);
  assert.ok(t.screen().includes("text r0"));
  t.view.handle({ type: "phase", phase: "discussion", round: 1 });
  assert.ok(t.screen().includes("text r0"), "previous step stays readable while agents think");
  t.say(1);
  assert.ok(t.screen().includes("text r1") && !t.screen().includes("text r0"));
  t.press("left");
  assert.ok(t.screen().includes("text r0"));
  t.check(1);
  assert.ok(t.screen().includes("text r0"), "reader who went back is not moved");
  t.press("l");
  assert.ok(t.screen().includes("shared 1") && t.screen().includes("1 of 3 aligned"));
});

test("a reader who scrolled down is not moved", () => {
  const t = setup();
  t.say(0);
  t.screen(80, 24);
  t.press("down");
  t.say(1);
  assert.ok(!t.screen(80, 24).includes("text r1"));
});

test("scroll hint matches the open page", () => {
  const t = setup();
  t.say(0);
  assert.ok(t.screen(80, 24).includes("more below"));
  t.view.handle({ type: "end", outcome: "consensus", conclusion: "Do X" });
  assert.ok(!t.screen(80, 24).includes("more below"));
});

test("wide terminals show answers side by side", () => {
  const t = setup(2);
  t.say(0, "a0");
  t.say(0, "a1");
  const row = (columns: number) => t.view.render(columns, 60).find((l) => l.includes("│"));
  assert.match(row(120)!, /Agent 0.*│.*Agent 1/);
  assert.equal(row(80), undefined);
});

test("failure keys resolve the choice; other keys control the debate", async () => {
  const t = setup();
  const choice = t.view.askFailure("a1", new Error("rate limit"), false);
  assert.ok(t.screen().includes("rate limit") && !t.screen().includes("drop agent"));
  t.press("d", "p", "r");
  assert.equal(await choice, "retry");
  assert.deepEqual(t.calls, []);
  t.press("p", "s", "q");
  assert.deepEqual(t.calls, ["pause true", "finish", "stop"]);
});

test("thoughts are typed between rounds without triggering commands", async () => {
  const t = setup();
  t.say(0);
  const type = (text: string) => [...text].forEach((c) => t.view.key({ name: c }, c));
  const comment = t.view.askComment(0);
  assert.ok(t.screen().includes("c add your thoughts") && !t.screen().includes("p pause"));
  t.press("p", "c");
  type("stop q");
  t.press("escape");
  assert.ok(t.screen().includes("c edit your thoughts"));
  t.press("c", "paste-start", "return");
  type("ps");
  t.press("paste-end");
  assert.ok(t.screen().includes("stop q ps"));
  for (const [columns, rows] of [[50, 14], [80, 24]] as const) assert.equal(t.view.render(columns, rows).length, rows);
  t.press("return");
  assert.equal(await comment, "stop q ps");
  assert.deepEqual(t.calls, []);
  t.view.handle({ type: "comment", round: 0, text: "stop q ps" });
  assert.match(t.screen(120, 90), /Your thoughts[^]*stop q ps/);

  const skipped = t.view.askComment(1);
  t.press("return");
  assert.equal(await skipped, undefined);
});

test("the result stays open until closed", async () => {
  const t = setup();
  t.say(0);
  t.view.handle({ type: "report", text: "the report" });
  t.view.handle({ type: "end", outcome: "consensus", conclusion: "Do X" });
  assert.ok(t.screen().includes("Agreed answer") && t.screen().includes("the report"));
  let closed = false;
  const done = t.view.closed().then(() => (closed = true));
  await Promise.resolve();
  assert.equal(closed, false);
  t.press("q");
  await done;
  assert.deepEqual(t.calls, []);
});

test("the stage shows what each agent is doing", async () => {
  const t = setup(3, true);
  const plain = (rows = 40) => stripVTControlCharacters(t.screen(120, rows));
  t.view.handle({ type: "turn-start", agentId: "a0" });
  t.view.handle({ type: "turn-start", agentId: "a1" });
  t.view.handle({ type: "lookup", agentId: "a1", what: "https://www.example.com" });
  t.say(0, "a2");
  assert.match(plain(), /THE CONSENSUS SHOW   OPENING/);
  assert.match(plain(), /● ● ● 0:00/);
  assert.match(plain(), /⌕ example\.com/);
  assert.match(plain(), /position r0 a2/);
  void t.view.askFailure("a0", new Error("down"), true);
  assert.match(plain(), /! needs help/);
  assert.ok(!plain(20).includes("▄"), "short terminals use the status list");
  t.press("v");
  assert.ok(!plain().includes("▄"));
});

test("reader pins a speaker as new pages arrive and returns to theatre", () => {
  const t = setup(2, true);
  t.say(0);
  t.say(0, "a1");
  t.press("t");
  const lines = t.view.render(180, 48);
  assert.equal(lines.filter(l => l.includes("▄")).length, 23);
  assert.ok(lines.every(l => width(l) < 180));
  t.press("f");
  assert.ok(!t.screen().includes("Agent 1"));
  t.press("tab");
  t.say(1);
  assert.match(t.screen(), /position r0 a1/);
  assert.ok(!t.screen().includes("▄"));
  t.press("escape", "l");
  assert.match(t.screen(), /THEATRE/);
  assert.match(t.screen(), /Before: position r0 a0/);
  assert.match(t.screen(), /Now: position r1 a0/);
});

test("every page fits every terminal size", () => {
  for (const show of [false, true]) for (const [columns, rows] of [[50, 14], [80, 24], [100, 24], [120, 40], [220, 60]] as const) {
    const t = setup(6, show);
    const fits = () => {
      const lines = t.view.render(columns, rows);
      assert.equal(lines.length, rows);
      for (const l of lines) assert.ok(width(l) < columns, `${columns}x${rows}: ${l}`);
    };
    fits();
    t.view.handle({ type: "turn-start", agentId: "a3" });
    for (let r = 0; r < 12; r++) {
      t.say(r);
      fits();
      t.check(r + 1);
      fits();
    }
    t.press("left", "pagedown", "pagedown");
    fits();
    t.view.askFailure("a2", new Error("long error ".repeat(60)), true);
    fits();
  }
});
