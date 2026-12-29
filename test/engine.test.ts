import assert from "node:assert/strict";
import { test } from "bun:test";
import { Debate, tally } from "../src/engine.ts";
import { maxCalls } from "../src/options.ts";
import { parseCheck, parseStatement } from "../src/prompts.ts";
import { clean, truncate, width, wrap } from "../src/text.ts";
import type { AskRequest, DebateConfig, DebateEvent, FailureChoice, Rule } from "../src/types.ts";

const kind = (r: AskRequest) =>
  r.schema ? "check" : r.prompt.includes("opening view") ? "opening" : r.prompt.includes("closing report") ? "report" : "reply";

/** A moderator check where the listed agents (e.g. "AB") are aligned. */
const check = (aligned: string, all = "ABC", statement = "Do X") =>
  JSON.stringify({ statement, open: "Why?", agents: [...all].map((name) => ({ name, agrees: aligned.includes(name), note: "because" })) });

function setup(answer: (kind: string, request: AskRequest) => string | Promise<string>, over: Partial<DebateConfig> = {}, choice: FailureChoice = "end") {
  const events: DebateEvent[] = [];
  const requests: AskRequest[] = [];
  const failures: string[] = [];
  const provider = {
    ask: async (r: AskRequest) => {
      requests.push(r);
      return await answer(kind(r), r) || `${kind(r)} by ${r.model}\nSTANCE: HOLD\nPOSITION: ${r.model} view`;
    },
  };
  const config: DebateConfig = {
    topic: "T", maxRounds: 2, rule: "unanimous", web: true, moderatorId: "a",
    agents: ["a", "b", "c"].map((id) => ({ id, name: id.toUpperCase(), provider: "claude", model: id })), ...over,
  };
  const debate = new Debate({
    config, providers: { claude: provider, codex: provider }, emit: (e) => events.push(e),
    onFailure: async (id) => (failures.push(id), choice),
  });
  return { debate, events, requests, failures, end: () => events.at(-1) as Extract<DebateEvent, { type: "end" }> };
}

const hang = (r: AskRequest) =>
  new Promise<string>((_, reject) => r.signal.addEventListener("abort", () => reject(r.signal.reason)));

test("Portuguese stays locked through replies, moderator checks and the report", async () => {
  const wrong = "This is a fairly long argument about why we should not invest in nuclear power because it is too expensive.";
  const answer = "Devemos avaliar os custos antes de decidir.";
  const t = setup((kind, request) => {
    const retry = request.prompt.includes("last response switched");
    if (kind === "check") return check("ABC", "ABC", retry ? answer : wrong);
    if (!retry && (kind === "report" || request.model === "a")) return answer + "\n\n" + wrong;
    return answer;
  }, { topic: "Qual é a melhor opção?" });
  assert.equal(await t.debate.run(), "consensus");
  assert.equal(t.debate.calls, maxCalls(3, 1) + 4);
  assert.ok(t.requests.every(r => r.system.includes("session language (pt)")));
  assert.ok(!JSON.stringify(t.events).includes(wrong));
  assert.ok(!t.requests.some(r => r.prompt.includes(wrong)));
});

test("explicit regional language overrides topic and limits automatic retries", async () => {
  const t = setup(() => "This is a fairly long argument about why we should not invest in nuclear power because it is too expensive.",
    { topic: "Should we invest?", language: "pt-PT" });
  assert.equal(await t.debate.run(), "ended-by-user");
  assert.ok(t.requests.every(r => r.system.includes("pt-PT")));
  assert.equal(t.requests.length, 6);
  assert.ok(t.failures.length > 0);
});

test("consensus ends the debate with the agreed statement", async () => {
  const t = setup((k) => (k === "check" ? check("ABC") : ""));
  assert.equal(await t.debate.run(), "consensus");
  assert.equal(t.end().conclusion, "Do X");
  assert.equal(t.debate.calls, maxCalls(3, 1));
});

test("one unaligned agent blocks unanimity until the round limit", async () => {
  const t = setup((k) => (k === "check" ? check("AC") : ""));
  assert.equal(await t.debate.run(), "no-consensus");
  assert.equal(t.end().conclusion, undefined);
  assert.equal(t.debate.calls, maxCalls(3, 2));
});

test("without a round limit the debate continues until consensus", async () => {
  let checks = 0;
  const t = setup((k) => (k === "check" ? check(++checks === 30 ? "ABC" : "A") : ""), { maxRounds: 0 });
  assert.equal(await t.debate.run(), "consensus");
  assert.equal(checks, 30);
});

test("agents answer each round in parallel and only see earlier rounds", async () => {
  let running = 0;
  let peak = 0;
  const t = setup(async (k, r) => {
    if (k === "check") return check("A");
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, r.model === "a" ? 1 : 5));
    running--;
    return `${k} by ${r.model} #${t.requests.filter((x) => kind(x) === "check").length + 1}`;
  });
  await t.debate.run();
  assert.equal(peak, 3);
  const replies = t.requests.filter((r) => kind(r) === "reply");
  assert.equal(replies.length, 6);
  for (const r of t.requests.filter((r) => kind(r) === "opening")) assert.ok(!r.prompt.includes("<transcript>"));
  for (const r of replies.slice(0, 3)) assert.ok(r.prompt.includes("opening by c") && !r.prompt.includes("reply by"));
  for (const r of replies.slice(3)) assert.ok(r.prompt.includes("reply by a #1") && r.prompt.includes("Open question: Why?") && !r.prompt.includes("#2"));
});

test("only agents get web access, and lookups are reported once per turn", async () => {
  const run = async (web: boolean) => {
    const t = setup((k, r) => (r.onLookup?.("q"), r.onLookup?.("q"), k === "check" ? check("ABC") : ""), { web });
    await t.debate.run();
    return t;
  };
  const on = await run(true);
  for (const r of on.requests) assert.equal(Boolean(r.web), ["opening", "reply"].includes(kind(r)));
  for (const e of on.events) if (e.type === "message") assert.deepEqual(e.lookups, ["q"]);
  assert.ok((await run(false)).requests.every((r) => !r.web && r.system.includes("no tools")));
});

test("tally rules", () => {
  const passed = (s: string, rule: Rule) => tally([...s].map((c) => c === "y"), rule).passed;
  assert.equal(passed("yyn", "majority"), true);
  assert.equal(passed("yn", "majority"), false);
  assert.equal(passed("yyn", "unanimous"), false);
  assert.equal(passed("y", "unanimous"), false);
});

test("a failed agent can be dropped and is not counted", async () => {
  const t = setup((k, r) => {
    if (r.model === "c") throw new Error("rate limit");
    return k === "check" ? check("AB", "AB") : "";
  }, {}, "drop");
  assert.equal(await t.debate.run(), "consensus");
  const result = t.events.find((e) => e.type === "tally");
  assert.equal(result?.type === "tally" && result.total, 2);
});

test("dropping below two agents is never consensus", async () => {
  const t = setup((k, r) => {
    if (r.model !== "a") throw new Error("down");
    return k === "check" ? check("ABC") : "";
  }, {}, "drop");
  assert.equal(await t.debate.run(), "no-consensus");
  assert.deepEqual(t.failures, ["b", "c"]);
});

test("retry repeats the failed turn", async () => {
  let failed = false;
  const t = setup((k) => {
    if (k === "check" && !failed) return (failed = true), "not json";
    return k === "check" ? check("ABC") : "";
  }, {}, "retry");
  assert.equal(await t.debate.run(), "consensus");
  assert.equal(t.failures.length, 1);
});

test("finish interrupts the turn but still reports", async () => {
  const t = setup((k, r) => (k === "reply" ? (setImmediate(() => t.debate.finish()), hang(r)) : ""));
  assert.equal(await t.debate.run(), "ended-by-user");
  assert.ok(t.events.some((e) => e.type === "report"));
});

test("stop interrupts everything and skips the report", async () => {
  const t = setup((k, r) => (k === "opening" ? (setImmediate(() => t.debate.stop()), hang(r)) : ""));
  assert.equal(await t.debate.run(), "stopped");
  assert.ok(!t.events.some((e) => e.type === "report"));
});

test("stopping during the report keeps the consensus result", async () => {
  const t = setup((k, r) => (k === "check" ? check("ABC") : k === "report" ? (setImmediate(() => t.debate.stop()), hang(r)) : ""));
  assert.equal(await t.debate.run(), "consensus");
});

test("pause holds the next turn until resumed", async () => {
  const t = setup((k) => (t.requests.length === 1 && t.debate.setPaused(true), k === "check" ? check("ABC") : ""));
  const running = t.debate.run();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.requests.length, 1); // paused before the other two started
  t.debate.setPaused(false);
  assert.equal(await running, "consensus");
});

test("statement and check parsing; a missing verdict is an error", () => {
  assert.deepEqual(parseStatement("I agree now.\n\n**STANCE:** REVISE\n**POSITION:** Use X."), { text: "I agree now.", position: "Use X.", revised: true });
  assert.equal(parseStatement("No trailer", "old").position, "old");
  const agents = ["A", "B"].map((name) => ({ id: name, name, provider: "claude" as const, model: "m" }));
  assert.equal(parseCheck(check("A", "AB"), agents).agents[1]!.agrees, false);
  assert.throws(() => parseCheck(check("A", "A"), agents), /verdict for B/);
});

test("terminal text is sanitized and fits", () => {
  assert.equal(clean("a\x1b[2Jb\r\nc\x07"), "ab\nc");
  for (const line of wrap("hello wide 日本語日本語 averyveryverylongword end", 10)) assert.ok(width(line) <= 10, line);
  assert.equal(width(truncate("日本語日本語", 6)), 5);
});
