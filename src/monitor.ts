import type { Debate } from "./engine.ts";
import { TextField } from "./form.ts";
import { notify } from "./notify.ts";
import { openScreen, type Key, type Screen } from "./screen.ts";
import { clock, OUTCOMES, ROUND_READY } from "./options.ts";
import { stageFits } from "./scene.ts";
import { seatOf } from "./seat.ts";
import { renderStage } from "./stage.ts";
import { clean, colour, paint, truncate, width, wrap, type Style } from "./text.ts";
import { MODERATOR, type DebateConfig, type DebateEvent, type FailureChoice, type Outcome } from "./types.ts";

const COLORS: Style[] = ["cyan", "magenta", "yellow", "green", "blue", "red"];
const SPINNER = [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"];
const oneLine = (text: string) => clean(text).replace(/\s+/g, " ").trim();

export interface View {
  start(debate: Debate): void;
  handle(event: DebateEvent): void;
  askFailure(agentId: string, error: Error, canDrop: boolean): Promise<FailureChoice>;
  /** Missing when nobody is there to comment. */
  askComment?(round: number): Promise<string | undefined>;
  /** Resolves once the user is done reading the result. */
  closed(): Promise<void>;
  stop(): void;
}

interface Row { id: string; name: string; color: Style; startedAt?: number; answered?: boolean; answeredAt?: number; revised?: boolean; position: string; moves: number; lookup?: string; agrees?: boolean; dropped?: boolean }
interface Card { previous?: string; lead: string; text: string; lookups?: string[]; badge?: [Style, string] }
interface Page { label: string; title: string; intro: { heading: string; text: string; style?: Style }[]; cards?: Map<string, Card>; outro: { heading: string; text: string }[] }
interface Failure { id: string; name: string; error: string; canDrop: boolean; resolve: (choice: FailureChoice) => void }

/** Full-screen view. Each step of the debate is its own page; state and rendering are independent of the terminal. */
export class Dashboard implements View {
  private config: DebateConfig;
  private rows: Row[];
  private moderator: Row = { id: MODERATOR, name: "Moderator", color: "white", position: "", moves: 0 };
  private pages: Page[] = [];
  private selected = 0;
  private scroll = 0;
  private scrollMax = 0;
  private room = 1;
  private phase: Extract<DebateEvent, { type: "phase" }> = { type: "phase", phase: "opening", round: 0 };
  private alignment: { round: number; accepted: number; total: number }[] = [];
  private failure?: Failure;
  /** Set while the debate holds for the user's thoughts; `typing` while they are being written. */
  private asking?: { field: TextField; typing: boolean; resolve: (text?: string) => void };
  private pasting = false;
  private outcome?: Outcome;
  private startedAt = Date.now();
  private endedAt?: number;
  private debate?: Pick<Debate, "calls" | "paused" | "setPaused" | "finish" | "stop">;
  private screen?: Screen;
  private timer?: NodeJS.Timeout;
  private show: boolean;
  private theatre = false;
  private reader = false;
  private focus?: string;
  private openQuestion = "";
  private exit = Promise.withResolvers<void>();

  constructor(config: DebateConfig, show = colour) {
    this.config = config;
    this.show = show;
    this.rows = config.agents.map((a, i) => ({ id: a.id, name: oneLine(a.name), color: COLORS[i % COLORS.length]!, position: "", moves: 0 }));
  }

  /** Separate from `start` so tests can drive the dashboard without a terminal. */
  attach(debate: NonNullable<Dashboard["debate"]>) {
    this.debate = debate;
  }

  start(debate: Debate) {
    this.attach(debate);
    this.screen = openScreen((c, r) => this.render(c, r), (text, key) => this.key(key, text));
    this.timer = setInterval(() => this.screen?.draw(), 120);
  }

  stop() {
    clearInterval(this.timer);
    this.screen?.close();
  }

  closed() {
    return this.outcome === "stopped" ? Promise.resolve() : this.exit.promise;
  }

  askFailure = (id: string, error: Error, canDrop: boolean) =>
    new Promise<FailureChoice>((resolve) => {
      this.failure = { id, name: this.row(id).name, error: oneLine(error.message), canDrop, resolve };
      this.alert(`${this.row(id).name} could not answer. Choose what to do.`);
      this.screen?.draw();
    });

  /** Calls the user back, unless they are already here. */
  private alert(body: string) {
    if (this.screen && !this.screen.focused) notify(`Consensus: ${truncate(oneLine(this.config.topic), 60)}`, body);
  }

  askComment = (round: number) =>
    new Promise<string | undefined>((resolve) => {
      this.asking = { field: new TextField(), typing: false, resolve };
      this.alert(ROUND_READY(round));
      this.screen?.draw();
    });

  private row = (id: string) => this.rows.find((r) => r.id === id) ?? this.moderator;

  /** Pages appear when they have something to show, so the previous step stays readable while agents think. */
  private page(label: string, title: string, cards = false): Page {
    let page = this.pages.find((p) => p.label === label);
    if (!page) {
      // Follow along, unless the reader has gone back or scrolled down.
      const following = !this.pages.length || !this.reader && this.selected >= this.pages.length - 1 && this.scroll === 0;
      page = { label, title, intro: [], outro: [], cards: cards ? new Map() : undefined };
      this.pages.push(page);
      if (following) this.selected = this.pages.length - 1;
    }
    return page;
  }

  handle = (event: DebateEvent) => {
    const row = "agentId" in event ? this.row(event.agentId) : this.moderator;
    switch (event.type) {
      case "phase":
        this.phase = event;
        this.asking = undefined;
        if (event.phase === "discussion") for (const r of this.rows) r.answered = false;
        break;
      case "turn-start":
        row.startedAt = Date.now();
        break;
      case "turn-end":
        row.startedAt = undefined;
        row.lookup = undefined;
        break;
      case "lookup":
        row.lookup = oneLine(event.what);
        break;
      case "delta": {
        const page = this.page("Result", "Final report");
        page.outro[0] ??= { heading: "Report", text: "" };
        page.outro[0].text += event.text;
        break;
      }
      case "report":
        this.page("Result", "Final report").outro[0] = { heading: "Report", text: event.text };
        break;
      case "message": {
        const previous = row.position;
        row.position = oneLine(event.position);
        row.answered = true;
        row.answeredAt = Date.now();
        row.revised = event.revised;
        if (event.revised) row.moves++;
        const page = event.round
          ? this.page(`Round ${event.round}`, `Round ${event.round}: what each agent thinks now`, true)
          : this.page("Opening", "Opening views, written independently", true);
        page.cards!.set(event.agentId, {
          previous: event.revised ? previous : undefined,
          lead: row.position, text: event.text, lookups: event.lookups,
          badge: event.round ? (event.revised ? ["yellow", "↻ changed position"] : ["dim", "held position"]) : undefined,
        });
        break;
      }
      case "check": {
        const page = this.page(`Check ${event.round}`, `Moderator check after round ${event.round}`, true);
        page.intro = [{ heading: "Possible shared answer", text: event.check.statement }];
        this.openQuestion = oneLine(event.check.open);
        if (event.check.open) page.outro = [{ heading: "Still open", text: event.check.open }];
        for (const a of event.check.agents) {
          this.row(a.agentId).agrees = a.agrees;
          page.cards!.set(a.agentId, { lead: "", text: a.note, badge: a.agrees ? ["green", "✓ aligned"] : ["red", "✗ not aligned"] });
        }
        break;
      }
      case "tally":
        this.alignment.push(event);
        this.page(`Check ${event.round}`, "", true).title += `: ${event.accepted} of ${event.total} aligned`;
        break;
      case "comment":
        this.page(event.round ? `Check ${event.round}` : "Opening", "", true).outro.push({ heading: "Your thoughts", text: event.text });
        break;
      case "dropped":
        row.dropped = true;
        break;
      case "end": {
        this.outcome = event.outcome;
        this.asking = undefined;
        this.endedAt = Date.now();
        if (event.outcome === "stopped") break;
        const page = this.page("Result", "");
        page.title = OUTCOMES[event.outcome];
        if (event.conclusion) page.intro = [{ heading: "Agreed answer", text: event.conclusion, style: "green" }];
        break;
      }
    }
    if (event.type !== "delta") this.screen?.draw();
  };

  key(key: Key, text?: string) {
    if (key.name === "paste-start" || key.name === "paste-end") return void (this.pasting = key.name === "paste-start");
    if (this.asking?.typing && !(key.ctrl && key.name === "c")) return this.write(this.asking, key, text);
    if (this.pasting) return; // pasted text is not a series of commands
    const { debate, failure, asking } = this;
    const quit = key.name === "q" || (key.ctrl && key.name === "c");
    if (key.name === "f" || (this.reader && key.name === "escape")) {
      this.reader = !this.reader;
      this.scroll = 0;
    } else if (key.name === "tab") {
      const cards = this.pages[this.selected]?.cards;
      const speakers = this.rows.filter(r => cards?.has(r.id));
      if (speakers.length) {
        const index = Math.max(0, speakers.findIndex(r => r.id === this.focus));
        this.focus = speakers[(index + 1) % speakers.length]!.id;
        this.reader = true;
        this.scroll = 0;
      }
    } else if (key.name === "t") {
      this.theatre = !this.theatre;
      this.show = true;
      this.reader = false;
    } else if (key.name === "left" || key.name === "right") {
      const next = this.selected + (key.name === "left" ? -1 : 1);
      if (next >= 0 && next < this.pages.length) (this.selected = next), (this.scroll = 0);
    } else if (key.name === "up") this.scrollBy(-1);
    else if (key.name === "down") this.scrollBy(1);
    else if (key.name === "pageup") this.scrollBy(-this.room + 1);
    else if (key.name === "pagedown" || key.name === "space") this.scrollBy(this.room - 1);
    else if (key.name === "v") {
      this.show = this.reader || !this.show;
      this.reader = false;
    }
    else if (key.name === "l") (this.selected = Math.max(0, this.pages.length - 1)), (this.scroll = 0);
    else if (this.outcome) {
      if (quit || key.name === "return" || key.name === "escape") this.exit.resolve();
    } else if (quit) {
      this.failure = undefined;
      debate?.stop();
    } else if (failure) {
      const choice = ({ r: "retry", d: "drop", e: "end" } as Record<string, FailureChoice>)[key.name ?? ""];
      if (!choice || (choice === "drop" && !failure.canDrop)) return;
      this.failure = undefined;
      failure.resolve(choice);
    } else if (asking && key.name === "c") asking.typing = true;
    else if (asking && (key.name === "return" || key.name === "enter")) this.answer(asking);
    else if (key.name === "p" && !asking) debate?.setPaused(!debate.paused);
    else if (key.name === "s") debate?.finish();
  }

  private write(asking: NonNullable<Dashboard["asking"]>, key: Key, text?: string) {
    const enter = key.name === "return" || key.name === "enter";
    if (enter && this.pasting) asking.field.key(" ", {});
    else if (key.name === "escape" || (enter && !asking.field.value.trim())) asking.typing = false;
    else if (enter) this.answer(asking, asking.field.value);
    else asking.field.key(text, key);
  }

  private answer(asking: NonNullable<Dashboard["asking"]>, text?: string) {
    this.asking = undefined;
    asking.resolve(text);
  }

  private scrollBy(lines: number) {
    this.scroll = Math.max(0, Math.min(this.scroll + lines, this.scrollMax));
  }

  private activity(): string {
    if (this.outcome) return OUTCOMES[this.outcome];
    const working = [...this.rows, this.moderator].some((r) => r.startedAt);
    if (this.failure) return `${this.failure.name} failed. Waiting for you`;
    if (this.asking) return "Waiting for your thoughts on this round";
    if (this.debate?.paused) return working ? "Pausing once current turns finish" : "Paused";
    const waiting = this.rows.filter((r) => r.startedAt).length;
    const left = waiting && waiting < this.rows.length ? ` (${waiting} still thinking)` : "";
    return {
      opening: `Agents are writing opening views${left}`,
      discussion: `Agents are thinking independently${left}`,
      check: "Moderator is checking if they are aligned",
      report: "Moderator is writing the report",
    }[this.phase.phase];
  }

  render(columns: number, height: number): string[] {
    const max = Math.max(20, columns - 1);
    const now = Date.now();
    const spin = SPINNER[Math.floor(now / 150) % SPINNER.length]!;
    const mode = this.reader ? "READER" : this.theatre && this.show ? "THEATRE" : "DEBATE";
    const language = this.config.language ? truncate(this.config.language.toUpperCase(), 12) + "  " : "";
    const stats = max < 45 ? mode : `${mode}  ${language}${this.debate?.calls ?? 0} calls  ${clock((this.endedAt ?? now) - this.startedAt)}`;
    const topic = truncate(oneLine(this.config.topic), Math.max(1, max - stats.length - 2));
    const top = [paint("bold", topic) + " ".repeat(Math.max(2, max - width(topic) - stats.length)) + paint("dim", stats)];

    const round = this.phase.round || this.alignment.at(-1)?.round;
    const step = round ? `Round ${round}${this.config.maxRounds ? ` of ${this.config.maxRounds}` : ""}` : "Opening";
    const activity = truncate(`${this.outcome ? "■" : this.debate?.paused || this.failure || this.asking ? "‖" : spin} ${step}  ${this.activity()}`, max);
    const attention = this.failure || this.asking || this.debate?.paused || (this.outcome && this.outcome !== "consensus");
    top.push(paint(["bold", attention ? "yellow" : "green"], activity), "");

    const names = Math.min(20, Math.floor(max / 4), Math.max(...this.rows.map((r) => width(r.name))));
    const strip = this.rows.map((r) => {
      const status = r.dropped ? "dropped" : r.startedAt ? `${spin} ${clock(now - r.startedAt)}` : r.answered ? "answered" : "waiting";
      const mark = r.agrees === undefined ? " " : r.agrees ? paint("green", "✓") : paint("red", "✗");
      const name = truncate(r.name, names);
      const info = truncate(r.lookup ? `⌕ ${r.lookup}` : r.position || "no position yet", Math.max(1, max - names - 15));
      return `${paint(r.color, `● ${name}`)}${" ".repeat(names - width(name))} ${mark} ${paint(r.startedAt ? "bold" : "dim", status.padEnd(9))} ${r.position && !r.lookup ? info : paint("dim", info)}`;
    });
    const stageWidth = max;
    const stage = !this.reader && this.show && height >= (this.theatre ? 24 : 30) && stageFits(this.rows.length, stageWidth);
    if (stage) {
      const large = this.theatre && height >= 42;
      const compact = height < (this.theatre ? 30 : 40);
      const sign = `THE CONSENSUS SHOW   ${this.outcome === "consensus" ? "CONSENSUS!" : step.toUpperCase()}`;
      const show = { phase: this.phase.phase, outcome: this.outcome, paused: this.debate?.paused, failed: this.failure?.id, tally: this.alignment.at(-1) };
      const seats = this.rows.map((r, i) => seatOf(r, i, show, now));
      top.pop();
      top.push(...renderStage(seats, seatOf(this.moderator, 0, show, now), sign, stageWidth, compact, now, large));
    }
    // On short terminals the page matters more than the per-agent positions.
    if (!this.reader && !stage && height >= strip.length + 19) top.push(...strip, "");
    if (!this.reader && this.alignment.length && height - top.length >= 16) {
      const history = this.alignment.slice(-6).map((a) => `R${a.round} ${"●".repeat(a.accepted)}${"○".repeat(a.total - a.accepted)}`).join("  ");
      const last = this.alignment.at(-1)!;
      const percent = Math.round(100 * last.accepted / last.total);
      top.push(paint("green", truncate(`Aligned  ${percent}%   ${history}`, max)));
      if (this.openQuestion && !this.outcome && this.phase.phase === "discussion") {
        top.push(paint("yellow", truncate(`Still open  ·  ${this.openQuestion}`, max)));
      }
    }

    const page = this.pages[this.selected];
    top.push(this.tabs(max), "");
    this.room = Math.max(1, height - top.length - this.footer(max).length);
    const body = page ? this.body(page, max) : [paint("dim", truncate("Opening views will appear here as each agent finishes.", max))];
    this.scrollMax = Math.max(0, body.length - this.room);
    this.scroll = Math.min(this.scroll, this.scrollMax);
    const visible = body.slice(this.scroll, this.scroll + this.room);
    while (visible.length < this.room) visible.push("");
    // Built last: its scroll hints depend on this page.
    return [...top, ...visible, ...this.footer(max)].slice(0, height);
  }

  /** Step list, windowed around the open page when it does not fit. */
  private tabs(max: number): string {
    const labels = this.pages.map((p) => ` ${p.label} `);
    if (!labels.length) return "";
    let from = this.selected;
    let to = this.selected + 1;
    const size = () => labels.slice(from, to).reduce((n, l) => n + width(l) + 1, 4);
    for (let grew = true; grew;) {
      grew = false;
      if (to < labels.length && size() + width(labels[to]!) + 1 <= max) to++, (grew = true);
      if (from > 0 && size() + width(labels[from - 1]!) + 1 <= max) from--, (grew = true);
    }
    const shown = labels.slice(from, to).map((l, i) => (from + i === this.selected ? paint("inverse", truncate(l, max - 4)) : paint("dim", l)));
    return `${from ? "‹ " : ""}${shown.join(" ")}${to < labels.length ? " ›" : ""}`;
  }

  private body(page: Page, max: number): string[] {
    const reading = Math.min(max, 84);
    const margin = " ".repeat(Math.floor((max - reading) / 2));
    const lines = [paint("bold", truncate(page.title, reading)), ""];
    const section = ({ heading, text, style }: { heading: string; text: string; style?: Style }) =>
      lines.push(paint(["bold", ...(style ? [style] : [])] as Style, heading), ...wrap(clean(text).trim(), reading), "");
    page.intro.forEach(section);
    if (page.cards) {
      const agents = this.rows.filter((r) => page.cards!.has(r.id) || r.startedAt && page === this.pages.at(-1));
      if (this.reader) {
        const speaker = agents.find(r => r.id === this.focus && page.cards!.has(r.id)) ?? agents.find(r => page.cards!.has(r.id));
        if (speaker) {
          this.focus = speaker.id;
          agents.splice(0, agents.length, speaker);
        }
      }
      const perRow = Math.max(1, Math.min(agents.length, 3, Math.floor((max + 3) / 58)));
      const size = Math.min(84, Math.floor((max - (perRow - 1) * 3) / perRow));
      const inset = this.reader ? "" : " ".repeat(Math.floor((max - perRow * size - (perRow - 1) * 3) / 2));
      for (let i = 0; i < agents.length; i += perRow) {
        const cells = agents.slice(i, i + perRow).map((r) => this.card(r, page.cards!.get(r.id), size));
        for (let y = 0; y < Math.max(...cells.map((c) => c.length)); y++) {
          lines.push(inset + cells.map((c) => (c[y] ?? "") + " ".repeat(Math.max(0, size - width(c[y] ?? "")))).join(paint("dim", " │ ")).trimEnd());
        }
        lines.push("");
      }
    }
    page.outro.forEach(section);
    return lines.slice(0, -1).map(line => this.reader || !page.cards ? margin + line : line);
  }

  /** Conclusion first, reasoning underneath. */
  private card(row: Row, card: Card | undefined, size: number): string[] {
    const badge = card?.badge ? truncate(card.badge[1], size - 6) : "";
    const name = truncate(`● ${row.name}`, Math.max(3, size - width(badge) - 2));
    const title = paint(["bold", row.color] as Style, name) + (badge ? `  ${paint(card!.badge![0], badge)}` : "");
    if (!card) return [title, paint("dim", "thinking…")];
    return [
      title,
      paint(row.color, "─".repeat(size)),
      ...(card.previous ? [...wrap(`Before: ${card.previous}`, size)] : []),
      ...(card.lead ? [...wrap(card.previous ? `Now: ${card.lead}` : card.lead, size).map((l) => paint("bold", l)), ""] : []),
      ...wrap(clean(card.text).trim(), size),
      ...(card.lookups?.length ? ["", ...card.lookups.map((l) => paint("dim", truncate(`⌕ ${oneLine(l)}`, size)))] : []),
    ];
  }

  private footer(max: number): string[] {
    const more = this.scrollMax > this.scroll;
    const behind = this.selected < this.pages.length - 1;
    const browse = [
      this.pages.length > 1 && "←→ steps",
      this.scrollMax > 0 && `↑↓ scroll${more ? " (more below)" : ""}`,
      behind && "l latest",
    ].filter(Boolean).join("   ");
    if (this.failure) {
      const error = wrap(`${this.failure.name}: ${this.failure.error}`, max).slice(0, 3);
      return ["", ...error.map((l) => paint("red", l)), paint(["bold", "yellow"], truncate(`r retry${this.failure.canDrop ? "   d drop agent" : ""}   e end and summarize   q stop now`, max))];
    }
    if (this.asking?.typing) {
      return ["", paint(["bold", "yellow"], truncate("Your thoughts for the next round", max)), ...this.asking.field.render(max, 4, true),
        paint("dim", truncate("enter send   esc back to reading", max))];
    }
    const views = this.reader ? "Tab speaker   Esc back" : `f read   t ${this.theatre ? "debate" : "theatre"}   v stage`;
    if (this.asking) {
      const draft = this.asking.field.value.trim() ? "c edit your thoughts   enter continue without them" : "c add your thoughts   enter next round";
      return [paint("cyan", truncate([browse, views].filter(Boolean).join("   "), max)), paint(["bold", "yellow"], truncate(`${draft}   s summarize   q stop`, max))];
    }
    const actions = this.outcome ? "q close" : `p ${this.debate?.paused ? "resume" : "pause"}   s summarize   q stop`;
    return [paint("cyan", truncate([browse, views].filter(Boolean).join("   "), max)), paint("dim", truncate(actions, max))];
  }
}

/** Plain transcript for pipes and log files. */
export class Log implements View {
  private config: DebateConfig;
  constructor(config: DebateConfig) {
    this.config = config;
  }
  private name = (id: string) => this.config.agents.find((a) => a.id === id)?.name ?? "Moderator";
  private print = (...blocks: string[]) => console.log("\n" + blocks.map((b) => clean(b).trim()).join("\n"));

  start() {
    this.print(`Topic: ${this.config.topic}`);
  }
  stop() {}
  closed = () => Promise.resolve();
  askFailure = async (): Promise<FailureChoice> => "end"; // nobody is there to choose

  handle = (event: DebateEvent) => {
    switch (event.type) {
      case "phase":
        return this.print({ opening: "== Opening views", discussion: `== Round ${event.round}`, check: `== Moderator check ${event.round}`, report: "== Report" }[event.phase]);
      case "message":
        return this.print(`${this.name(event.agentId)}${event.revised ? " (changed position)" : ""}`, event.text, `Position: ${event.position}`, ...event.lookups.map((l) => `Looked up: ${l}`));
      case "check":
        return this.print(event.check.statement, ...event.check.agents.map((a) => `${this.name(a.agentId)} (${a.agrees ? "aligned" : "not aligned"}): ${a.note}`),
          ...(event.check.open ? [`Still open: ${event.check.open}`] : []));
      case "tally": return this.print(`${event.accepted} of ${event.total} aligned`);
      case "failure": return this.print(`${this.name(event.agentId)} failed: ${event.error}`);
      case "dropped": return this.print(`${this.name(event.agentId)} left the debate`);
      case "report": return this.print(event.text);
    }
  };
}

export const createView = (config: DebateConfig): View =>
  process.stdout.isTTY && process.stdin.isTTY ? new Dashboard(config) : new Log(config);

/** What stays in the terminal after the view closes. */
export function summary(outcome: Outcome, conclusion?: string): string {
  const color = outcome === "consensus" ? "green" : "yellow";
  return ["", paint(["bold", color], `■ ${OUTCOMES[outcome]}`), ...(conclusion ? wrap(clean(conclusion), Math.min(100, (process.stdout.columns || 100) - 1)) : [])].join("\n");
}
