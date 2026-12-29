import { test } from "bun:test";
import assert from "node:assert/strict";
import { Form } from "../src/form.ts";
import { width } from "../src/text.ts";
import type { Model } from "../src/types.ts";

const model = (provider: "claude" | "codex", id: string, efforts: string[]): Model =>
  ({ provider, id, name: id.toUpperCase(), description: `about ${id}`, efforts: efforts.map((e) => ({ id: e })) });
const models = [model("claude", "opus", ["low", "medium", "max"]), model("claude", "old", []), model("codex", "sol", ["low", "medium", "ultra"])];

const press = (form: Form, ...names: string[]) => names.forEach((name) => form.key(undefined, { name }));
const type = (form: Form, text: string) => [...text].forEach((c) => form.key(c, { name: c === " " ? "space" : c }));

test("defaults alternate providers and start needs a topic", () => {
  const form = new Form(models);
  press(form, "up", "return");
  assert.equal(form.result, undefined);
  assert.ok(form.render(100, 40).join("\n").includes("Type a topic first"));
  type(form, "tabs or spaces");
  press(form, "up", "return");
  assert.equal(form.result!.topic, "tabs or spaces");
  assert.deepEqual(form.result!.agents.map((a) => [a.name, a.effort]), [["OPUS", "medium"], ["SOL", "medium"], ["OPUS #2", "medium"]]);
});

test("changing model by filter resets an unsupported reasoning level", () => {
  const form = new Form(models);
  type(form, "t");
  press(form, "down", "right", "return", "down", "return"); // reasoning: medium -> max
  press(form, "left", "return");
  type(form, "sol");
  press(form, "return");
  press(form, "up", "up", "return");
  assert.deepEqual([form.result!.agents[0]!.model, form.result!.agents[0]!.effort], ["sol", "medium"]);
});

test("add and remove respect limits and keep the moderator", () => {
  const form = new Form(models, "", { agents: models.map((m) => ({ provider: m.provider, model: m.id })), moderator: 2 });
  type(form, "t");
  press(form, "down", "x");
  press(form, "x");
  assert.ok(form.render(100, 40).join("\n").includes("at least 2"));
  assert.equal(form.save().moderator, 1);
  press(form, "a", "a", "a", "a", "a");
  assert.equal(form.save().agents.length, 6);
});

test("settings cycle; escape leaves a picker unchanged; custom persona and name are used", () => {
  const form = new Form(models);
  type(form, "t");
  press(form, "down", "return", "down", "escape", "right", "right", "return", "up", "return");
  type(form, "A pirate");
  press(form, "return", "right", "return");
  type(form, "Al");
  press(form, "return", "up", "up", "up", "up", "right", "up", "right", "down", "down", "down", "return");
  const { agents, rule, maxRounds } = form.result!;
  assert.deepEqual([agents[0]!.model, agents[0]!.persona, agents[0]!.name, rule, maxRounds], ["opus", "A pirate", "Al", "majority", 1]);
});

test("language picker remembers regional choices and can return to Auto", () => {
  const form = new Form(models);
  type(form, "An English topic");
  press(form, "down", "down", "down", "down", "down", "return");
  type(form, "portuguese");
  const list = form.render(80, 24).join("\n");
  assert.match(list, /pt-PT/);
  assert.match(list, /pt-BR/);
  press(form, "return", "down", "down", "down", "down", "down", "return");
  assert.equal(form.result?.language, "pt-PT");
  const next = new Form(models, "", JSON.parse(JSON.stringify(form.save())));
  assert.equal(next.save().language, "pt-PT");
  press(next, "down", "down", "down", "down", "down", "right");
  assert.equal(next.save().language, "pt-BR");
  press(next, "left", "left");
  assert.equal(next.save().language, undefined);
});

test("pasted newlines stay in the topic", () => {
  const form = new Form(models);
  press(form, "paste-start");
  type(form, "a");
  form.key("\r", { name: "return" });
  type(form, "b");
  press(form, "paste-end", "up", "return");
  assert.equal(form.result!.topic, "a b");
});

test("saved setups drop models that are gone", () => {
  const form = new Form(models, "", { agents: [{ provider: "claude", model: "gone" }, { provider: "codex", model: "sol", effort: "ultra" }, { provider: "claude", model: "opus" }] });
  assert.deepEqual(form.save().agents.map((a) => [a.model, a.effort]), [["sol", "ultra"], ["opus", "medium"]]);
});

test("every screen fits the terminal and keeps the focus visible", () => {
  for (const [columns, rows] of [[50, 14], [80, 24], [160, 50]] as const) {
    const form = new Form(models, "status ".repeat(30));
    type(form, "a long topic 日本語 ".repeat(30));
    const check = () => {
      const lines = form.render(columns, rows);
      assert.ok(lines.length <= rows);
      for (const line of lines) assert.ok(width(line) < columns, `${columns}: ${line}`);
      return lines.join("\n");
    };
    for (let i = 0; i < 10; i++) {
      assert.ok(check().includes("›"));
      press(form, "down");
    }
    press(form, "down", "return");
    assert.ok(check().includes("›"));
  }
});
