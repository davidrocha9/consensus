import type { Agent, Model, Outcome, ProviderId, Rule } from "./types.ts";

// Shared by the terminal form and the desktop window, so nothing here may touch Node or the terminal.

export interface Option<T> { value: T; label: string; hint?: string }

export const PROVIDER_NAMES: Record<ProviderId, string> = { claude: "Claude", codex: "Codex", gemini: "Gemini" };

export const LOGIN: Record<ProviderId, { command: string; args: string[]; install: string }> = {
  claude: { command: "claude", args: ["auth", "login"], install: "https://code.claude.com/docs" },
  codex: { command: "codex", args: ["login"], install: "https://developers.openai.com/codex" },
  gemini: { command: "agy", args: ["login"], install: "https://antigravity.google/product/antigravity-cli" },
};

export const PERSONAS: Record<string, string> = {
  skeptic: "Skeptic. Test every claim, look for missing evidence and hidden assumptions.",
  pragmatist: "Pragmatist. Judge ideas by cost, feasibility, and what happens in practice.",
  visionary: "Visionary. Weigh long-term upside and possibilities others dismiss too early.",
  "first-principles": "First-principles thinker. Reason up from fundamentals, not convention.",
  contrarian: "Contrarian. Make the strongest honest case for the view the others are neglecting.",
};

const languageNames = new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" });
export const LANGUAGES: Option<string | undefined>[] = [
  { value: undefined, label: "Auto", hint: "match the topic language" },
  ..."pt-PT pt-BR en es fr de it ar bn bg ca zh-Hans zh-Hant hr cs da nl et fi el he hi hu id ja ko lv lt ms no fa pl ro ru sk sl sv th tr uk ur vi"
    .split(" ").map(value => ({ value, label: languageNames.of(value)!, hint: value })),
];
export const ROUNDS = [0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20]; // 0: until consensus
export const RULES: Option<Rule>[] = [
  { value: "unanimous", label: "unanimous", hint: "every agent is aligned" },
  { value: "majority", label: "majority", hint: "more than half are aligned" },
];
export const MIN_AGENTS = 2;
export const MAX_AGENTS = 6;

/** Every agent answers, then the moderator checks. */
export const callsPerRound = (agents: number) => agents + 1;
/** Upper bound without retries: openings, rounds, then the report. Infinite when there is no round limit. */
export const maxCalls = (agents: number, rounds: number) => agents + (rounds || Infinity) * callsPerRound(agents) + 1;

export const usage = (agents: number, rounds: number) =>
  rounds ? `up to ${maxCalls(agents, rounds)} model calls` : `${callsPerRound(agents)} model calls per round`;

export const defaultEffort = (model: Model) =>
  model.efforts.find((e) => e.id === "medium")?.id ?? model.defaultEffort ?? model.efforts[0]?.id;

export function uniqueName(base: string, agents: Agent[]): string {
  let name = base;
  for (let i = 2; agents.some((a) => a.name === name); i++) name = `${base} #${i}`;
  return name;
}

/** A saved agent refers to a model by id; the model itself comes from the signed-in account. */
export interface SetupAgent { provider: ProviderId; model: string; effort?: string; persona?: string; name?: string }

/** Gives each agent an id and a name nobody else has. */
export function nameAgents(agents: SetupAgent[], models: Model[]): Agent[] {
  const out: Agent[] = [];
  for (const [i, { name, ...a }] of agents.entries()) {
    const model = models.find((m) => m.provider === a.provider && m.id === a.model);
    out.push({ id: `agent-${i + 1}`, name: uniqueName(name ?? model?.name ?? a.model, out), ...a });
  }
  return out;
}

export const OUTCOMES: Record<Outcome, string> = {
  consensus: "Consensus reached", "no-consensus": "No consensus", "ended-by-user": "Ended by you", stopped: "Stopped",
};
export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export const ROUND_READY = (round: number) => `${round ? `Round ${round} is done` : "The opening views are in"}. Add your thoughts or continue.`;
