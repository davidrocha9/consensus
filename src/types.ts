export type ProviderId = "claude" | "codex" | "gemini";

export interface Model {
  provider: ProviderId;
  id: string;
  name: string;
  description: string;
  efforts: { id: string; description?: string }[];
  defaultEffort?: string;
}

export interface Connection {
  provider: ProviderId;
  label: string;
  state: "ready" | "signed-out" | "missing" | "error";
  /** Human-readable account or problem summary. Never contains credentials. */
  detail: string;
  /** True when usage is billed per token instead of drawn from a plan. */
  metered?: boolean;
  models: Model[];
}

export interface AskRequest {
  model: string;
  effort?: string;
  system: string;
  prompt: string;
  schema?: object;
  signal: AbortSignal;
  onDelta?: (text: string) => void;
  /** Allow web search and page reading. Nothing else is ever allowed. */
  web?: boolean;
  /** Called with each search query or page URL. */
  onLookup?: (what: string) => void;
}

export interface Provider {
  id: ProviderId;
  connect(): Promise<Connection>;
  ask(request: AskRequest): Promise<string>;
  close(): void;
}

export interface Agent {
  id: string;
  name: string;
  provider: ProviderId;
  model: string;
  effort?: string;
  persona?: string;
}

export type Rule = "unanimous" | "majority";

/** A document the user attached. Only its text ever reaches an agent, never the file or its path. */
export interface ContextFile { name: string; text: string }

export interface DebateConfig {
  topic: string;
  /** Background every agent reads before each turn. The moderator judges only the transcript. */
  files?: ContextFile[];
  language?: string;
  agents: Agent[];
  /** 0 means keep going until consensus. */
  maxRounds: number;
  rule: Rule;
  /** Agents may use the web. The moderator never does; it judges only the transcript. */
  web: boolean;
  /** Agent whose model is reused, in a fresh context, to check alignment and write the report. */
  moderatorId: string;
}

/** The moderator's reading of where every agent stands after a round. */
export interface Check {
  /** The answer the agents share, or the best-supported one if they are still apart. */
  statement: string;
  /** What still has to be settled. Empty when nothing is. */
  open: string;
  agents: { agentId: string; agrees: boolean; note: string }[];
}

export type Outcome = "consensus" | "no-consensus" | "ended-by-user" | "stopped";
export type FailureChoice = "retry" | "drop" | "end";

export type DebateEvent =
  | { type: "phase"; phase: "opening" | "discussion" | "check" | "report"; round: number }
  | { type: "turn-start"; agentId: string }
  | { type: "delta"; agentId: string; text: string }
  | { type: "lookup"; agentId: string; what: string }
  | { type: "turn-end"; agentId: string }
  | { type: "message"; agentId: string; round: number; text: string; position: string; revised: boolean; lookups: string[] }
  | { type: "check"; round: number; check: Check }
  | { type: "tally"; round: number; accepted: number; total: number; passed: boolean }
  /** The debate is holding for the user's thoughts on the round. The next phase means it moved on. */
  | { type: "waiting"; round: number }
  | { type: "comment"; round: number; text: string }
  | { type: "failure"; agentId: string; error: string; canDrop: boolean }
  | { type: "dropped"; agentId: string }
  | { type: "paused"; paused: boolean }
  | { type: "report"; text: string }
  | { type: "end"; outcome: Outcome; conclusion?: string };

export const MODERATOR = "moderator";
