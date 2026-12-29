import assert from "node:assert/strict";
import { test } from "bun:test";
import { DebateView } from "../desktop/ui/view.ts";
import { DEMO, demoProviders } from "../src/demo.ts";
import { Debate } from "../src/engine.ts";
import type { DebateEvent } from "../src/types.ts";
import type { Timed } from "../desktop/api.ts";

test("a debate looks the same live and replayed", async () => {
  const live = new DebateView({ ...DEMO, files: undefined }, "x");
  const events: Timed[] = [];
  const debate = new Debate({
    config: DEMO, providers: demoProviders(1000), onFailure: async () => "end",
    emit: (event) => (events.push({ at: events.length + 1, event }), live.apply(event, events.length)),
  });
  await debate.run();
  assert.deepEqual(live.rounds.map((r) => [r.round, r.messages.size, r.tally?.accepted]), [[0, 4, undefined], [1, 4, 3], [2, 4, 4]]);
  assert.equal(live.calls, debate.calls);
  assert.equal(live.outcome, "consensus");
  assert.ok(live.done && live.conclusion && live.report.includes("Conclusion"));
  const past = DebateView.replay(live.config, events, "x");
  assert.deepEqual(past.rounds, live.rounds);
  assert.ok(past.agents.every((a) => a.startedAt === undefined && a.answeredAt === undefined));

  const cut = DebateView.replay(live.config, events.slice(0, 8), "x");
  assert.match(cut.broken!, /interrupted/);
  assert.equal(cut.show.outcome, "stopped");
});

test("a failure waits for the user and clears on retry", () => {
  const view = new DebateView({ ...DEMO, files: undefined });
  view.apply({ type: "failure", agentId: "agent-2", error: "limit", canDrop: true }, 1);
  assert.equal(view.show.failed, "agent-2");
  view.apply({ type: "turn-start", agentId: "agent-2" }, 2);
  assert.equal(view.failure, undefined);
});

test("a comment belongs to its round, and the wait ends with the next phase", () => {
  const view = new DebateView({ ...DEMO, files: undefined });
  view.apply({ type: "waiting", round: 0 }, 1);
  assert.ok(view.waiting);
  view.apply({ type: "comment", round: 0, text: "Think of tacos" }, 2);
  view.apply({ type: "phase", phase: "discussion", round: 1 }, 3);
  assert.ok(!view.waiting);
  assert.equal(view.rounds[0]!.comment, "Think of tacos");
});

test("only answers not yet on screen count as new, and a replay has none", () => {
  const say = (agentId: string, round: number, position: string): DebateEvent =>
    ({ type: "message", agentId, round, text: "", position, revised: false, lookups: [] });
  const config = { ...DEMO, files: undefined };
  const view = new DebateView(config);
  view.apply(say("agent-1", 0, "A"), 1);
  view.apply(say("agent-2", 0, "B"), 1);
  assert.ok(view.markSeen({ id: "agent-1", rounds: [0, 1] }));
  assert.ok(!view.markSeen({ id: "agent-1", rounds: [0, 1] }));
  assert.deepEqual([view.isNew("agent-1", 0), view.isNew("agent-2", 0), view.isNew("agent-1", 1)], [false, true, false]);
  view.apply(say("agent-1", 1, "C"), 2);
  assert.ok(view.isNew("agent-1", 1));
  // Until an agent answers in the new round, its earlier position still stands.
  assert.equal(view.lastWord("agent-2", 1)?.position, "B");
  assert.equal(view.lastWord("agent-1", 0)?.position, "A");
  const past = DebateView.replay(config, [{ at: 1, event: say("agent-1", 0, "A") }], "x");
  assert.ok(!past.isNew("agent-1", 0));
});
