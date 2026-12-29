import { test } from "bun:test";
import assert from "node:assert/strict";
import { lookups } from "../src/providers/codex.ts";

test("codex lookups list searches, or every page opened", () => {
  assert.deepEqual(lookups({ query: "a", action: { type: "search", query: "a", queries: ["a", "b"] }, results: [{ url: "x" }] }), ["a", "b"]);
  assert.deepEqual(lookups({ query: "", action: { type: "other" }, results: [{ url: "x" }, { url: "y" }, { url: "x" }] }), ["x", "y"]);
  assert.deepEqual(lookups({ query: "x", action: { type: "openPage", url: "x" }, results: [{ url: "x" }, { url: "y" }] }), ["x", "y"]);
  assert.deepEqual(lookups({ query: "", action: null, results: null }), []);
});
