import { test } from "bun:test";
import assert from "node:assert/strict";
import { DEMO, demoProviders } from "../src/demo.ts";
import { Debate } from "../src/engine.ts";

test("the demo reaches consensus in two rounds", async () => {
  let rounds = 0;
  const debate = new Debate({
    config: DEMO, providers: demoProviders(500), onFailure: async (_, error) => { throw error; },
    emit: (event) => { if (event.type === "tally") rounds = event.round; },
  });
  assert.equal(await debate.run(), "consensus");
  assert.equal(rounds, 2);
});
