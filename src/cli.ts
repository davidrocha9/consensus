#!/usr/bin/env bun
import { parseArgs } from "node:util";
import * as p from "@clack/prompts";
import { DEMO, demoProviders } from "./demo.ts";
import { detectLanguage, languageTag } from "./language.ts";
import { Debate } from "./engine.ts";
import { createView, summary } from "./monitor.ts";
import { ClaudeProvider } from "./providers/claude.ts";
import { CodexProvider } from "./providers/codex.ts";
import { configure } from "./form.ts";
import { readContextFiles } from "./files.ts";
import { defaultEffort, PERSONAS, uniqueName } from "./options.ts";
import { Cancelled, connect, describe } from "./setup.ts";
import { Store } from "./store.ts";
import type { Agent, DebateConfig, Model, Outcome } from "./types.ts";

const HELP = `consensus: watch Claude and Codex agents debate until they agree

  consensus                      open the setup screen
  consensus models               show subscriptions, models and reasoning levels
  consensus demo                 preview the show with scripted agents; uses no plan
  consensus run [options] TOPIC  start without the setup questions
    -a, --agent provider:model[:reasoning[:persona]]   repeat 2 to 6 times
    -r, --rounds N               maximum rounds (default 5, 0 = until consensus)
        --rule unanimous|majority
        --lang pt-PT             debate language (default: match topic)
        --no-web                 agents use only what they know
    -f, --file PATH              give every agent this file's text; repeat for more
                                 (text, code, CSV, PDF, Word; also works without "run")

  Personas: ${Object.keys(PERSONAS).join(", ")}
  Example:  consensus run -a claude:sonnet:high -a codex:gpt-6.2-sol:medium:skeptic "Tabs or spaces?"`;

export function parseAgent(spec: string, models: Model[], agents: Agent[]): Agent {
  const [provider, name = "", effort, persona] = spec.split(":");
  const candidates = models.filter((m) => m.provider === provider);
  const model = candidates.find((m) => m.id === name) ?? candidates.find((m) => m.id.includes(name) && name);
  if (!model) throw new Error(`No model matches "${spec}". Run "consensus models" to see what you have.`);
  if (effort && !model.efforts.some((e) => e.id === effort)) {
    throw new Error(`${model.name} reasoning must be one of: ${model.efforts.map((e) => e.id).join(", ") || "(not adjustable)"}`);
  }
  if (persona && !PERSONAS[persona]) throw new Error(`Unknown persona "${persona}". Choose from: ${Object.keys(PERSONAS).join(", ")}`);
  return {
    id: `agent-${agents.length + 1}`, name: uniqueName(model.name, agents), provider: model.provider, model: model.id,
    effort: effort || defaultEffort(model), persona: persona ? PERSONAS[persona] : undefined,
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      agent: { type: "string", short: "a", multiple: true, default: [] },
      file: { type: "string", short: "f", multiple: true, default: [] },
      lang: { type: "string" },
      rounds: { type: "string", short: "r", default: "5" },
      rule: { type: "string", default: "unanimous" },
      "no-web": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || (command && !["models", "run", "demo"].includes(command))) return console.log(HELP);
  if (!command && !process.stdin.isTTY) throw new Error('Interactive setup needs a terminal. Use "consensus run" instead.');

  if (command === "demo") {
    const view = createView(DEMO);
    const debate = new Debate({
      config: DEMO, providers: demoProviders(), emit: (event) => view.handle(event),
      onFailure: (id, error, canDrop) => view.askFailure(id, error, canDrop),
    });
    view.start(debate);
    try {
      await debate.run();
      await view.closed();
    } finally {
      view.stop();
    }
    return;
  }

  const files = await readContextFiles(values.file);
  const providers = { claude: new ClaudeProvider(), codex: new CodexProvider() };
  try {
    if (!command) p.intro("Consensus");
    const connections = command
      ? await Promise.all([providers.claude.connect(), providers.codex.connect()])
      : await connect([providers.claude, providers.codex]);
    if (command) for (const c of connections) console.log(describe(c));
    const models = connections.flatMap((c) => c.models);

    if (command === "models") {
      for (const m of models) console.log(`  ${m.provider}:${m.id.padEnd(28)} ${m.efforts.map((e) => e.id).join(" ") || "(reasoning not adjustable)"}`);
      return;
    }
    if (!models.length) throw new Error("No models available. Sign in to Claude or Codex first.");

    let config: DebateConfig;
    if (command === "run") {
      const topic = rest.join(" ").trim();
      const maxRounds = Number(values.rounds);
      if (!topic) throw new Error("Give a topic to debate.");
      if (values.agent.length < 2 || values.agent.length > 6) throw new Error("Use --agent 2 to 6 times.");
      if (!Number.isInteger(maxRounds) || maxRounds < 0 || maxRounds > 20) throw new Error("--rounds must be from 0 to 20.");
      if (values.rule !== "unanimous" && values.rule !== "majority") throw new Error("--rule must be unanimous or majority.");
      const agents: Agent[] = [];
      for (const spec of values.agent) agents.push(parseAgent(spec, models, agents));
      config = { topic, agents, maxRounds, rule: values.rule, web: !values["no-web"], moderatorId: agents[0]!.id };
    } else {
      config = await configure(models, connections);
    }

    if (files.length) config.files = files;
    config.language = values.lang === undefined ? config.language ?? detectLanguage(config.topic) : languageTag(values.lang);
    const store = new Store(config);
    const view = createView(config);
    let conclusion: string | undefined;
    const debate = new Debate({
      config, providers, onFailure: (id, error, canDrop) => view.askFailure(id, error, canDrop),
      emit: (event) => {
        store.handle(event);
        view.handle(event);
        if (event.type === "end") conclusion = event.conclusion;
      },
    });
    let outcome: Outcome;
    view.start(debate);
    try {
      outcome = await debate.run();
      await view.closed();
    } finally {
      view.stop();
    }
    console.log(summary(outcome, conclusion));
    console.log(`\nSaved to ${store.dir}`);
  } finally {
    providers.claude.close();
    providers.codex.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    if (error instanceof Cancelled) p.cancel("Cancelled");
    else console.error(`Error: ${error.message}`);
    process.exit(1);
  },
);
