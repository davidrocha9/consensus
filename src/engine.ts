import { detectLanguage, drifted, languageRule } from "./language.ts";
import * as prompts from "./prompts.ts";
import {
  MODERATOR, type Agent, type AskRequest, type DebateConfig, type DebateEvent, type FailureChoice,
  type Outcome, type Provider, type ProviderId, type Rule,
} from "./types.ts";

function checkProse(raw: string) {
  const check = JSON.parse(raw);
  return [check.statement, check.open, ...check.agents.map((a: { note: string }) => a.note)].join("\n");
}

/** Thrown to unwind the debate when the user ends it. */
class Ended extends Error {}

export function tally(agreements: boolean[], rule: Rule) {
  const accepted = agreements.filter(Boolean).length;
  const total = agreements.length;
  return { accepted, total, passed: total >= 2 && (rule === "unanimous" ? accepted === total : accepted > total / 2) };
}

export interface DebateOptions {
  config: DebateConfig;
  providers: Record<ProviderId, Pick<Provider, "ask">>;
  emit: (event: DebateEvent) => void;
  /** Asked when a turn fails. A failed agent is never silently counted as agreeing. */
  onFailure: (agentId: string, error: Error, canDrop: boolean) => Promise<FailureChoice>;
  /** Asked after the openings and after each round that another will follow. Without it, rounds run back to back. */
  onRoundEnd?: (round: number) => Promise<string | undefined>;
}

export class Debate {
  calls = 0;
  paused = false;
  private language?: string;
  private options: DebateOptions;
  private active: Agent[];
  private entries: prompts.Entry[] = [];
  private positions = new Map<string, string>();
  /** Lookups made during each agent's latest turn. */
  private lookups = new Map<string, string[]>();
  private abort = new AbortController();
  private reporting = false;
  private ending?: "ended-by-user" | "stopped";
  private resumed = Promise.withResolvers<void>();
  private failures: Promise<unknown> = Promise.resolve();

  constructor(options: DebateOptions) {
    this.options = options;
    this.language = options.config.language ?? detectLanguage(options.config.topic);
    this.active = [...options.config.agents];
  }

  /** Takes effect before the next turn; turns already running finish. */
  setPaused(paused: boolean) {
    if (paused === this.paused || this.ending) return;
    this.paused = paused;
    if (paused) this.resumed = Promise.withResolvers();
    else this.resumed.resolve();
    this.options.emit({ type: "paused", paused });
  }

  /** Cut the discussion short but still write the report. */
  finish() {
    if (this.reporting) return;
    this.end("ended-by-user");
  }

  /** Abandon everything now, including a report in progress. */
  stop() {
    this.end("stopped");
  }

  private end(how: "ended-by-user" | "stopped") {
    if (this.ending === "stopped" || this.ending === how) return;
    this.ending = how;
    this.paused = false;
    this.resumed.resolve();
    this.abort.abort(new Ended());
  }

  async run(): Promise<Outcome> {
    const { emit } = this.options;
    let outcome: Outcome = "no-consensus";
    let conclusion: string | undefined;
    try {
      conclusion = await this.debate();
      if (conclusion) outcome = "consensus";
    } catch (e) {
      if (!(e instanceof Ended)) throw e;
      outcome = this.ending ?? "ended-by-user";
    }
    if (outcome !== "stopped" && this.entries.length) {
      if (this.ending !== "stopped") this.abort = new AbortController();
      this.reporting = true;
      try {
        emit({ type: "phase", phase: "report", round: 0 });
        const result = {
          consensus: "consensus reached", "no-consensus": "no consensus reached",
          "ended-by-user": "the spectator ended the debate before consensus",
        }[outcome];
        const text = await this.moderate({ prompt: prompts.reportPrompt(this.options.config.topic, this.entries, result, conclusion) }, (raw) => raw);
        emit({ type: "report", text });
      } catch (e) {
        if (!(e instanceof Ended)) throw e; // debate result stands even without a report
      }
    }
    emit({ type: "end", outcome, conclusion });
    return outcome;
  }

  /** Returns the agreed statement, or undefined if the round limit is reached. */
  private async debate(): Promise<string | undefined> {
    const { config, emit } = this.options;
    const { topic } = config;
    const documents = prompts.documentsBlock(config.files);

    emit({ type: "phase", phase: "opening", round: 0 });
    await this.everyoneSpeaks(0, documents + prompts.openingPrompt(topic));

    for (let round = 1; (!config.maxRounds || round <= config.maxRounds) && this.active.length >= 2; round++) {
      await this.hearUser(round - 1);
      emit({ type: "phase", phase: "discussion", round });
      await this.everyoneSpeaks(round, documents + prompts.replyPrompt(topic, this.entries, round));
      if (this.active.length < 2) break;

      emit({ type: "phase", phase: "check", round });
      const agents = this.active;
      const names = agents.map((a) => a.name);
      const check = await this.moderate(
        { prompt: prompts.checkPrompt(topic, this.entries, names, round), schema: prompts.checkSchema(names) },
        (raw) => prompts.parseCheck(raw, agents));
      emit({ type: "check", round, check });
      const result = tally(check.agents.map((a) => a.agrees), config.rule);
      emit({ type: "tally", round, ...result });
      this.entries.push({
        speaker: "Moderator", round,
        text: [`Possible shared answer: ${check.statement}`,
          ...check.agents.map((a, i) => `${names[i]}: ${a.agrees ? "aligned" : "not aligned"}. ${a.note}`),
          ...(check.open ? [`Open question: ${check.open}`] : [])].join("\n"),
      });
      if (result.passed) return check.statement;
    }
    return undefined;
  }

  /** Lets the user comment on the round that just ended. What they say joins the transcript. */
  private async hearUser(round: number) {
    const { emit, onRoundEnd } = this.options;
    if (!onRoundEnd) return;
    const { signal } = this.abort;
    signal.throwIfAborted();
    emit({ type: "waiting", round });
    const text = (await this.unlessEnded(onRoundEnd(round), signal))?.trim();
    if (!text) return;
    emit({ type: "comment", round, text });
    this.entries.push({ speaker: prompts.USER, round, text });
  }

  /**
   * All agents answer the same prompt in parallel. Each answer is shown as it lands, but joins
   * the shared transcript only once everyone is done, so nobody sees another's answer early.
   */
  private async everyoneSpeaks(round: number, prompt: string) {
    const entries = await this.everyone(async (agent) => {
      const raw = await this.speak(agent, prompt);
      return raw === undefined ? undefined : this.record(agent, round, raw);
    });
    this.entries.push(...entries);
  }

  private record(agent: Agent, round: number, raw: string): prompts.Entry {
    const { text, position, revised } = prompts.parseStatement(raw, this.positions.get(agent.id));
    this.positions.set(agent.id, position);
    this.options.emit({ type: "message", agentId: agent.id, round, text, position, revised, lookups: this.lookups.get(agent.id) ?? [] });
    return { speaker: agent.name, round, text: `${text}\n${revised ? "Revised" : round ? "Unchanged" : "Initial"} position: ${position}` };
  }

  private async everyone<T>(turn: (agent: Agent) => Promise<T | undefined>): Promise<T[]> {
    // allSettled so nothing is still running when the debate unwinds
    const results = await Promise.allSettled(this.active.map(turn));
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    return results.flatMap((r) => (r.status === "fulfilled" && r.value !== undefined ? [r.value] : []));
  }

  private speak(agent: Agent, prompt: string): Promise<string | undefined> {
    const { agents, web, files } = this.options.config;
    const others = agents.filter((a) => a.id !== agent.id).map((a) => a.name);
    return this.turn(agent.id, agent, { prompt, system: prompts.agentSystem(agent, others, web, Boolean(files?.length)), web }, false, (raw) => raw);
  }

  private async moderate<T>(request: Pick<AskRequest, "prompt" | "schema">, parse: (raw: string) => T): Promise<T> {
    const { config } = this.options;
    const agent = config.agents.find((a) => a.id === config.moderatorId) ?? config.agents[0]!;
    // Structured output is not readable while it streams, so only prose is shown live.
    return (await this.turn(MODERATOR, agent, { ...request, system: prompts.MODERATOR_SYSTEM }, !request.schema, parse))!;
  }

  /** Runs one model call, returning undefined if the user drops the agent. */
  private async turn<T>(
    id: string, agent: Agent, request: Pick<AskRequest, "prompt" | "schema" | "system" | "web">, stream: boolean, parse: (raw: string) => T,
  ): Promise<T | undefined> {
    const { emit, providers } = this.options;
    const { signal } = this.abort;
    const rule = languageRule(this.language);
    let correcting = false;
    while (true) {
      if (this.paused) await this.resumed.promise;
      signal.throwIfAborted();
      emit({ type: "turn-start", agentId: id });
      this.calls++;
      const lookups: string[] = [];
      this.lookups.set(id, lookups);
      let error: Error;
      try {
        const raw = await providers[agent.provider].ask({
          ...request, system: `${request.system}\n${rule}`,
          prompt: correcting ? `${request.prompt}\nYour last response switched languages. Rewrite it. ${rule}` : request.prompt,
          model: agent.model, effort: agent.effort, signal,
          onLookup: (what) => {
            if (signal.aborted || lookups.includes(what)) return;
            lookups.push(what);
            emit({ type: "lookup", agentId: id, what });
          },
          onDelta: stream && !this.language ? (text) => signal.aborted || emit({ type: "delta", agentId: id, text }) : undefined,
        });
        const result = parse(raw);
        if (this.language) {
          const prose = request.schema ? checkProse(raw) : stream ? raw : prompts.parseStatement(raw).text;
          if (drifted(prose, this.language)) {
            if (correcting) throw new Error(`Response switched away from ${this.language} twice`);
            correcting = true;
            continue;
          }
        }
        return result;
      } catch (e) {
        signal.throwIfAborted();
        error = e as Error;
      } finally {
        emit({ type: "turn-end", agentId: id });
      }
      correcting = false;
      const choice = await this.resolveFailure(id, error, signal);
      if (choice === "drop") {
        this.active = this.active.filter((a) => a.id !== id);
        emit({ type: "dropped", agentId: id });
        return undefined;
      }
      if (choice === "end") {
        this.finish();
        signal.throwIfAborted();
        throw new Ended();
      }
    }
  }

  /** Parallel turns can fail together, so the user is asked about one at a time. */
  private resolveFailure(id: string, error: Error, signal: AbortSignal): Promise<FailureChoice> {
    const canDrop = id !== MODERATOR;
    const ask = this.failures.then(() => {
      signal.throwIfAborted();
      this.options.emit({ type: "failure", agentId: id, error: error.message, canDrop });
      return this.unlessEnded(this.options.onFailure(id, error, canDrop), signal);
    });
    this.failures = ask.catch(() => {});
    return ask;
  }

  /** Waits for the user's answer, but not past the end of the debate. */
  private unlessEnded<T>(answer: Promise<T>, signal: AbortSignal): Promise<T> {
    const aborted = new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    return Promise.race([answer, aborted]);
  }
}
