import type { Performer, Show } from "../../src/seat.ts";
import { MODERATOR, type Check, type DebateEvent, type Outcome } from "../../src/types.ts";
import type { Past, ShownConfig, Timed } from "../api.ts";

export type Message = Extract<DebateEvent, { type: "message" }> & { previous?: string };
/** Everything said in one round, with the moderator's check of it. Round 0 is the opening. */
export interface Round {
  round: number;
  messages: Map<string, Message>;
  check?: Check;
  tally?: { accepted: number; total: number };
  /** What the user said after it. */
  comment?: string;
}
export interface Failure { agentId: string; error: string; canDrop: boolean }

/** One debate as the window shows it, built from the same events live or replayed. */
export class DebateView {
  readonly id?: string;
  readonly config: ShownConfig;
  readonly agents: Performer[];
  readonly moderator: Performer = { id: MODERATOR, name: "Moderator", position: "" };
  rounds: Round[] = [];
  /** What has been on screen, so new answers can be marked. A replay has nothing new. */
  private seen = new Set<string>();
  private replayed = false;
  phase: Extract<DebateEvent, { type: "phase" }> = { type: "phase", phase: "opening", round: 0 };
  calls = 0;
  paused = false;
  failure?: Failure;
  /** The debate holds until the user comments or continues. */
  waiting = false;
  /** The comment being written, kept here so looking at another debate does not lose it. */
  draft = "";
  report = "";
  conclusion?: string;
  outcome?: Outcome;
  /** Set when the debate broke down, or its log simply ends. */
  broken?: string;
  startedAt?: number;
  endedAt?: number;

  constructor(config: ShownConfig, id?: string) {
    this.config = config;
    this.id = id;
    this.agents = config.agents.map(({ id, name }) => ({ id, name, position: "" }));
  }

  static replay(config: ShownConfig, events: Timed[], id: string): DebateView {
    const view = new DebateView(config, id);
    for (const { at, event } of events) view.apply(event, at);
    view.finish(events.at(-1)?.at ?? 0);
    view.replayed = true;
    for (const agent of view.agents) agent.answeredAt = undefined;
    return view;
  }

  get done() {
    return this.endedAt !== undefined;
  }

  find = (id: string): Performer => this.agents.find((a) => a.id === id) ?? this.moderator;

  get show(): Show {
    const tally = this.rounds.findLast((r) => r.tally)?.tally;
    return { phase: this.phase.phase, outcome: this.outcome ?? (this.broken ? "stopped" : undefined), paused: this.paused, failed: this.failure?.agentId, tally };
  }

  get hasResult() {
    return Boolean(this.report || this.conclusion || (this.outcome && this.outcome !== "stopped"));
  }

  get latest() {
    return this.rounds.at(-1);
  }

  /** Whether this participant, agent or moderator, has something to read in a round. */
  spoke(id: string, round: number): boolean {
    const found = this.rounds.find((r) => r.round === round);
    return Boolean(id === MODERATOR ? found?.check : found?.messages.has(id));
  }

  /** An agent's most recent answer up to and including a round. */
  lastWord(id: string, round: number): Message | undefined {
    return this.rounds.findLast((r) => r.round <= round && r.messages.has(id))?.messages.get(id);
  }

  isNew(id: string, round: number): boolean {
    return !this.replayed && this.spoke(id, round) && !this.seen.has(`${id} ${round}`);
  }

  get resultIsNew() {
    return !this.replayed && this.hasResult && !this.seen.has("result");
  }

  /** Returns whether anything was still marked as new. */
  markSeen(at: "result" | { id: string; rounds: number[] }): boolean {
    const keys = at === "result" ? (this.hasResult ? ["result"] : []) : at.rounds.filter((r) => this.spoke(at.id, r)).map((r) => `${at.id} ${r}`);
    const fresh = keys.filter((key) => !this.seen.has(key));
    for (const key of fresh) this.seen.add(key);
    return fresh.length > 0 && !this.replayed;
  }

  private at(round: number): Round {
    let found = this.rounds.find((r) => r.round === round);
    if (!found) this.rounds.push((found = { round, messages: new Map() }));
    return found;
  }

  apply(event: DebateEvent, at: number) {
    this.startedAt ??= at;
    switch (event.type) {
      case "phase":
        this.phase = event;
        this.waiting = false;
        break;
      case "turn-start": {
        const performer = this.find(event.agentId);
        performer.startedAt = at;
        performer.lookup = undefined;
        this.calls++;
        this.failure = undefined;
        break;
      }
      case "turn-end": {
        const performer = this.find(event.agentId);
        performer.startedAt = performer.lookup = undefined;
        break;
      }
      case "lookup":
        this.find(event.agentId).lookup = event.what;
        break;
      case "message": {
        const agent = this.find(event.agentId);
        this.at(event.round).messages.set(event.agentId, { ...event, previous: event.revised ? agent.position : undefined });
        Object.assign(agent, { position: event.position, revised: event.revised, answeredAt: at });
        break;
      }
      case "check":
        this.at(event.round).check = event.check;
        for (const { agentId, agrees } of event.check.agents) this.find(agentId).agrees = agrees;
        break;
      case "tally":
        this.at(event.round).tally = event;
        break;
      case "waiting":
        this.waiting = true;
        this.draft = "";
        break;
      case "comment":
        this.at(event.round).comment = event.text;
        break;
      case "failure":
        this.failure = event;
        break;
      case "dropped":
        this.find(event.agentId).dropped = true;
        this.failure = undefined;
        break;
      case "paused":
        this.paused = event.paused;
        break;
      case "delta":
        this.report += event.text;
        break;
      case "report":
        this.report = event.text;
        break;
      case "end":
        this.outcome = event.outcome;
        this.conclusion = event.conclusion;
        this.finish(at);
        break;
    }
  }

  finish(at: number, error?: string) {
    if (!this.outcome) this.broken ??= error ?? "This debate was interrupted before it finished.";
    this.endedAt ??= at;
    this.failure = undefined;
    this.paused = this.waiting = false;
    for (const performer of [...this.agents, this.moderator]) performer.startedAt = performer.lookup = undefined;
  }
}

const DAY = 86_400_000;

/** Newest first within each group; empty groups are left out. */
export function groupPast(past: Past[], now = Date.now()): { name: string; items: Past[] }[] {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const name = (d: Past) => (d.pinned ? "Pinned" : d.at >= midnight ? "Today" : d.at >= midnight - DAY ? "Yesterday" : d.at >= midnight - 7 * DAY ? "Previous 7 days" : "Older");
  return ["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"]
    .map((group) => ({ name: group, items: past.filter((d) => name(d) === group) })).filter(({ items }) => items.length);
}
