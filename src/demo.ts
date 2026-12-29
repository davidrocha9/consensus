import type { AskRequest, DebateConfig, Provider, ProviderId } from "./types.ts";

export const DEMO: DebateConfig = {
  topic: "Demo: is a hot dog a sandwich?", maxRounds: 0, rule: "unanimous", web: true, moderatorId: "agent-1",
  agents: [
    { id: "agent-1", name: "Opus", provider: "claude", model: "1" },
    { id: "agent-2", name: "Sol", provider: "codex", model: "2" },
    { id: "agent-3", name: "Haiku", provider: "claude", model: "3" },
    { id: "agent-4", name: "Neon", provider: "gemini", model: "4" },
  ],
};

const LINES: Record<string, [string, string][]> = {
  "1": [["Bread, filling, handheld. The structure settles it.", "Yes, a hot dog is a sandwich."], ["The hinge point is fair, but subs have hinges too.", "Yes, it is a sandwich."], ["Everyday language can differ from the category, and that is fine.", "Yes by structure, though nobody calls it one."]],
  "2": [["Order a sandwich, receive a hot dog, and you would be surprised.", "No, usage says it is its own thing."], ["Usage still matters more than geometry to me.", "No, usage decides."], ["Separating structure from everyday naming resolves my objection.", "Yes by structure, but usage keeps its own name."]],
  "3": [["The bun is one piece. Sandwiches need two.", "No, the bun is hinged."], ["The sub example defeats my hinge rule.", "Yes, a sub is hinged too."], ["Structure and naming are separate questions.", "Yes by structure, with its own everyday name."]],
  "4": [["It is closer to a taco than a sandwich.", "It is a taco."], ["I looked for a definition that excludes subs but keeps this out, and found none.", "It is probably a sandwich."], ["I will leave the taco theory behind.", "Yes by structure, with its own everyday name."]],
};

/** Scripted agents, so the show can be previewed without signing in or using any plan. */
export function demoProviders(speed = 1): Record<ProviderId, Pick<Provider, "ask">> {
  let checks = 0;
  const turns: Record<string, number> = {};
  const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms / speed);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
  const ask = async ({ model, web, schema, signal, onLookup, onDelta }: AskRequest) => {
    if (schema) {
      await wait(3500, signal);
      const agreed = [["Opus", "Haiku", "Neon"], DEMO.agents.map((a) => a.name)][Math.min(checks++, 1)]!;
      return JSON.stringify({
        statement: "By structure a hot dog is a sandwich; in everyday speech it goes by its own name.",
        open: agreed.length === DEMO.agents.length ? "" : "Should everyday usage or structure decide the category?",
        agents: DEMO.agents.map(({ name }) => ({ name, agrees: agreed.includes(name), note: agreed.includes(name) ? "Accepts the structural definition." : "Still puts everyday usage first." })),
      });
    }
    if (!web) {
      for (const word of "Conclusion\nStructure makes it a sandwich, and usage gives it its own name.\n\nWhat changed minds\nSeparating the category question from the naming question.".split(/(?<=\s)/)) {
        await wait(60, signal);
        onDelta?.(word);
      }
      return "Conclusion\nStructure makes it a sandwich, and usage gives it its own name.\n\nWhat changed minds\nSeparating the category question from the naming question.";
    }
    const turn = turns[model] ?? 0;
    turns[model] = turn + 1;
    await wait(1500 + Number(model) * 500, signal);
    if (Number(model) % 2 === 0) {
      onLookup?.(["hot dog definition", "sandwich legal ruling", "sub sandwich hinge"][turn % 3]!);
      await wait(2500, signal);
    }
    const [text, position] = LINES[model]![Math.min(turn, 2)]!;
    return `${text}\nSTANCE: ${turn && (turn === 2 || Number(model) > 2) ? "REVISE" : "HOLD"}\nPOSITION: ${position}`;
  };
  return { claude: { ask }, codex: { ask }, gemini: { ask } };
}
