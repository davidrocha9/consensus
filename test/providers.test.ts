import { test } from "bun:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { lookups } from "../src/providers/codex.ts";
import { agentFile, GeminiProvider, parseModels } from "../src/providers/gemini.ts";

test("codex lookups list searches, or every page opened", () => {
  assert.deepEqual(lookups({ query: "a", action: { type: "search", query: "a", queries: ["a", "b"] }, results: [{ url: "x" }] }), ["a", "b"]);
  assert.deepEqual(lookups({ query: "", action: { type: "other" }, results: [{ url: "x" }, { url: "y" }, { url: "x" }] }), ["x", "y"]);
  assert.deepEqual(lookups({ query: "x", action: { type: "openPage", url: "x" }, results: [{ url: "x" }, { url: "y" }] }), ["x", "y"]);
  assert.deepEqual(lookups({ query: "", action: null, results: null }), []);
});

test("gemini models are grouped by reasoning level, leaving out other vendors and orchestrators", () => {
  const models = parseModels(["Fetching available models...", "gemini-4-neon-xhigh   Gemini Neon (XHigh)", "gemini-4-neon-high\tGemini Neon (High)", "gemini-4-neon-low Gemini Neon (Low)",
    "gemini-pro-orchestrator Orchestrator (Carbon)", "claude-x-high Claude X (High)", "gemini-plain Gemini Plain"].join("\n"));
  assert.deepEqual(models.map((m) => [m.id, m.name, m.efforts.map((e) => e.id)]), [["gemini-4-neon", "Gemini Neon", ["low", "high", "xhigh"]], ["gemini-plain", "Gemini Plain", []]]);
});

test("gemini runs locked down, and any other tool aborts the turn", async () => {
  const dir = mkdtempSync(join(tmpdir(), "consensus-agy-"));
  const path = process.env.PATH;
  // Stands in for the CLI: records how it was called, then replies with the events in reply.jsonl.
  writeFileSync(join(dir, "agy"), `#!/bin/sh\npwd > "${dir}/cwd"\nprintf '%s\\n' "$@" > "${dir}/args"\ncat .agents/agents/consensus.md > "${dir}/agent"\ncat > "${dir}/stdin"\ncat "${dir}/reply.jsonl"\n`);
  chmodSync(join(dir, "agy"), 0o755);
  process.env.PATH = `${dir}${delimiter}${path}`;
  const reply = (...events: object[]) => writeFileSync(join(dir, "reply.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const tool = (name: string, parameters = {}) => ({ event: "step_update", step_update: { step_type: "tool", tool_name: name, tool_info: { name, parameters } } });
  const done = (result: object) => ({ event: "result", result: { status: "SUCCESS", response: "", ...result } });
  const ask = (more = {}) => new GeminiProvider().ask({ model: "gemini-4-neon", effort: "high", system: "Be brief.", prompt: "line\n\"two\"", signal: new AbortController().signal, ...more });
  try {
    const found: string[] = [];
    reply(tool("search_web", { query: "tabs" }), done({ response: "Tabs." }));
    assert.equal(await ask({ web: true, onLookup: (q: string) => found.push(q) }), "Tabs.");
    assert.deepEqual(found, ["tabs"]);
    assert.equal(JSON.parse(readFileSync(join(dir, "stdin"), "utf8")).message.content, "line\n\"two\"");
    const args = readFileSync(join(dir, "args"), "utf8").split("\n");
    assert.equal(args[args.indexOf("--model") + 1], "gemini-4-neon-high");
    assert.ok(JSON.parse(args[args.indexOf("--settings") + 1]!).permissions.deny.includes("command(*)"));
    assert.equal(readFileSync(join(dir, "agent"), "utf8"), agentFile("Be brief.", true));
    assert.ok(!existsSync(readFileSync(join(dir, "cwd"), "utf8").trim()), "the turn's folder is removed");
    assert.match(agentFile("", false), /^tools: \[\]$/m);

    reply(done({ response: "{}", structured_output: { a: 1 } }));
    assert.equal(await ask({ schema: {} }), '{"a":1}');
    reply(tool("search_web", { query: "x" }), done({ response: "hi" }));
    await assert.rejects(ask({ web: false }), /tried to use a tool \(search_web\)/);
    reply(tool("run_command"), done({ response: "hi" }));
    await assert.rejects(ask({ web: true }), /tried to use a tool \(run_command\)/);
    reply({ event: "result", result: { status: "ERROR", error: "quota reached" } });
    await assert.rejects(ask(), /quota reached/);
  } finally {
    process.env.PATH = path;
    rmSync(dir, { recursive: true });
  }
});
