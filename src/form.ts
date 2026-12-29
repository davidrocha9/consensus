import { loadSetup, restoreSetup, saveSetup, type Setup } from "./last-setup.ts";
import { defaultEffort, LANGUAGES, MAX_AGENTS, MIN_AGENTS, nameAgents, PERSONAS, PROVIDER_NAMES, ROUNDS, RULES, usage, type Option } from "./options.ts";
import { openScreen, type Key, type Screen } from "./screen.ts";
import { Cancelled } from "./setup.ts";
import { clean, paint, truncate, width, wrap, type Style } from "./text.ts";
import type { Agent, Connection, DebateConfig, Model, Rule } from "./types.ts";

interface Draft { model: Model; effort?: string; persona?: string; name?: string }
interface Picker { title: string; options: Option<any>[]; index: number; filter: string; pick: (value: any) => void }
interface Editor { title: string; field: TextField; done: (value: string) => void }

const COLUMNS = ["model", "reasoning", "persona", "name"] as const;

const pad = (text: string, size: number) => {
  const fitted = truncate(text, size);
  return fitted + " ".repeat(Math.max(0, size - width(fitted)));
};

export class TextField {
  private chars: string[];
  private cursor: number;
  constructor(value = "") {
    this.chars = [...value];
    this.cursor = this.chars.length;
  }
  get value() {
    return this.chars.join("");
  }
  /** Returns whether the key was used. */
  key(text: string | undefined, key: Key): boolean {
    if (key.name === "left") this.cursor = Math.max(0, this.cursor - 1);
    else if (key.name === "right") this.cursor = Math.min(this.chars.length, this.cursor + 1);
    else if (key.name === "home" || (key.ctrl && key.name === "a")) this.cursor = 0;
    else if (key.name === "end" || (key.ctrl && key.name === "e")) this.cursor = this.chars.length;
    else if (key.name === "backspace") {
      if (this.cursor) this.chars.splice(--this.cursor, 1);
    } else if (key.name === "delete") this.chars.splice(this.cursor, 1);
    else if (key.ctrl && key.name === "u") this.chars.splice(0, this.cursor), (this.cursor = 0);
    else {
      const typed = key.ctrl || key.meta ? "" : clean(text ?? "").replace(/\n/g, " ");
      if (!typed) return false;
      this.chars.splice(this.cursor, 0, ...typed);
      this.cursor += [...typed].length;
    }
    return true;
  }
  /** Shows the rows nearest the cursor when the text is taller than `rows`. */
  render(max: number, rows: number, focused: boolean): string[] {
    if (!focused) {
      const lines = wrap(this.value, max);
      return lines.length > rows ? [...lines.slice(0, rows - 1), truncate(lines.slice(rows - 1).join(" "), max)] : lines;
    }
    const marked = [...this.chars.slice(0, this.cursor), "█", ...this.chars.slice(this.cursor)].join("");
    const lines = wrap(marked, max);
    const at = lines.findIndex((line) => line.includes("█"));
    const from = Math.max(0, Math.min(at - rows + 1, lines.length - rows));
    return lines.slice(from, from + rows);
  }
}

/** Single-screen setup. Holds state and renders lines; terminal handling lives in `configure`. */
export class Form {
  result?: DebateConfig;
  cancelled = false;
  private models: Model[];
  private status: string;
  private topic = new TextField();
  private agents: Draft[];
  private maxRounds = 0;
  private rule: Rule = "unanimous";
  private language?: string;
  private web = true;
  private moderator = 0;
  private row = 0;
  private column = 0;
  private picker?: Picker;
  private editor?: Editor;
  private message = "";
  private pasting = false;

  constructor(models: Model[], status = "", saved?: any) {
    this.models = models;
    this.status = status;
    const firsts = [...new Set(models.map((m) => m.provider))].map((id) => models.find((m) => m.provider === id)!);
    this.agents = [0, 1, 2].map((i) => this.draft(firsts[i % firsts.length]!));
    this.restore(saved);
  }

  private draft = (model: Model): Draft => ({ model, effort: defaultEffort(model) });

  private restore(saved: unknown) {
    const setup = restoreSetup(saved, this.models);
    this.language = setup.language;
    if (!setup.agents) return;
    this.agents = setup.agents.map(({ provider, model, ...rest }) =>
      ({ ...rest, model: this.models.find((m) => m.provider === provider && m.id === model)! }));
    if (setup.maxRounds !== undefined) this.maxRounds = setup.maxRounds;
    if (setup.rule) this.rule = setup.rule;
    if (setup.web !== undefined) this.web = setup.web;
    if (setup.moderator !== undefined) this.moderator = setup.moderator;
  }

  save(): Setup {
    return {
      agents: this.agents.map(({ model, effort, persona, name }) => ({ provider: model.provider, model: model.id, effort, persona, name })),
      language: this.language, maxRounds: this.maxRounds, rule: this.rule, web: this.web, moderator: this.moderator,
    };
  }

  private get named(): Agent[] {
    return nameAgents(this.save().agents, this.models);
  }

  private get rows(): string[] {
    return ["topic", ...this.agents.map((_, i) => `agent:${i}`), ...(this.agents.length < MAX_AGENTS ? ["add"] : []), "language", "web", "rounds", "rule", "moderator", "start"];
  }

  private get current() {
    return this.rows[this.row]!;
  }

  private get agentIndex() {
    return this.current.startsWith("agent:") ? Number(this.current.slice(6)) : -1;
  }

  key(text: string | undefined, key: Key) {
    if (key.name === "paste-start") return void (this.pasting = true);
    if (key.name === "paste-end") return void (this.pasting = false);
    if (this.pasting && (key.name === "return" || key.name === "enter")) [text, key] = [" ", {}];
    if (key.ctrl && key.name === "c") return void (this.cancelled = true);
    this.message = "";
    if (this.picker) return this.pickerKey(this.picker, text, key);
    if (this.editor) return this.editorKey(this.editor, text, key);

    const enter = key.name === "return" || key.name === "enter";
    const count = this.rows.length;
    if (key.name === "up" || (key.name === "tab" && key.shift)) this.row = (this.row + count - 1) % count;
    else if (key.name === "down" || key.name === "tab") this.row = (this.row + 1) % count;
    else if (this.current === "topic") {
      if (enter) this.row++;
      else this.topic.key(text, key);
    } else if (this.agentIndex >= 0) this.agentKey(this.agentIndex, key, enter || key.name === "space");
    else if (this.current === "add") {
      if (enter || key.name === "space" || key.name === "a") this.add();
    } else if (this.current === "start") {
      if (enter) this.start();
    } else {
      const setting = this.settings()[this.current as "rounds"];
      const step = key.name === "right" ? 1 : key.name === "left" ? -1 : 0;
      const at = setting.options.findIndex((o) => o.value === setting.value);
      if (step) setting.pick(setting.options[(at + step + setting.options.length) % setting.options.length]!.value);
      else if (enter || key.name === "space") this.open(setting.title, setting.options, setting.value, setting.pick);
    }
  }

  private settings(): Record<"language" | "web" | "rounds" | "rule" | "moderator", { title: string; value: any; options: Option<any>[]; pick: (v: any) => void }> {
    return {
      language: { title: "Language", value: this.language, options: LANGUAGES, pick: (v) => (this.language = v) },
      web: {
        title: "Web access", value: this.web, pick: (v) => (this.web = v),
        options: [{ value: true, label: "on", hint: "agents can search and read pages" }, { value: false, label: "off", hint: "agents use only what they know; faster" }],
      },
      rounds: {
        title: "Max rounds", value: this.maxRounds, pick: (v) => (this.maxRounds = v),
        options: ROUNDS.map((value) => ({ value, label: value ? String(value) : "until consensus", hint: usage(this.agents.length, value) })),
      },
      rule: { title: "Consensus", value: this.rule, options: RULES, pick: (v) => (this.rule = v) },
      moderator: {
        title: "Moderator", value: this.moderator, pick: (v) => (this.moderator = v),
        options: this.named.map((a, value) => ({ value, label: a.name, hint: "checks alignment, writes the report" })),
      },
    };
  }

  private add() {
    if (this.agents.length >= MAX_AGENTS) return void (this.message = `${MAX_AGENTS} agents is the maximum`);
    const last = this.agents.at(-1)!.model.provider;
    this.agents.push(this.draft(this.models.find((m) => m.provider !== last) ?? this.models[0]!));
    this.row = this.agents.length;
    this.column = 0;
  }

  private agentKey(index: number, key: Key, enter: boolean) {
    const agent = this.agents[index]!;
    const title = `Agent ${index + 1}`;
    if (key.name === "left") this.column = Math.max(0, this.column - 1);
    else if (key.name === "right") this.column = Math.min(COLUMNS.length - 1, this.column + 1);
    else if (key.name === "a") this.add();
    else if (key.name === "x" || key.name === "delete" || key.name === "backspace") {
      if (this.agents.length <= MIN_AGENTS) return void (this.message = `A debate needs at least ${MIN_AGENTS} agents`);
      this.agents.splice(index, 1);
      if (this.moderator === index) this.moderator = 0;
      else if (this.moderator > index) this.moderator--;
      this.row = Math.min(this.row, this.agents.length);
    } else if (enter) {
      switch (COLUMNS[this.column]) {
        case "model":
          return this.open(`${title} model`, this.models.map((m) => ({ value: m, label: `${PROVIDER_NAMES[m.provider].padEnd(6)}  ${m.name}`, hint: m.description })),
            agent.model, (model: Model) => {
              agent.model = model;
              if (!model.efforts.some((e) => e.id === agent.effort)) agent.effort = defaultEffort(model);
            });
        case "reasoning":
          if (!agent.model.efforts.length) return void (this.message = `${agent.model.name} has no reasoning setting`);
          return this.open(`${title} reasoning`, agent.model.efforts.map((e) => ({ value: e.id, label: e.id, hint: e.description })), agent.effort, (v) => (agent.effort = v));
        case "persona": {
          const preset = !agent.persona || Object.values(PERSONAS).includes(agent.persona);
          return this.open(`${title} persona`, [
            { value: undefined, label: "none", hint: "no assigned perspective" },
            ...Object.entries(PERSONAS).map(([label, value]) => ({ value, label, hint: value })),
            { value: "custom", label: "custom…", hint: preset ? "write your own" : agent.persona },
          ], preset ? agent.persona : "custom", (v) => {
            if (v !== "custom") agent.persona = v;
            else this.edit(`${title} persona`, preset ? "" : agent.persona!, (value) => (agent.persona = value || undefined));
          });
        }
        case "name":
          return this.edit(`${title} name (empty uses the model name)`, agent.name ?? "", (value) => (agent.name = value || undefined));
      }
    }
  }

  private open<T>(title: string, options: Option<T>[], value: T, pick: (value: T) => void) {
    this.picker = { title, options, index: Math.max(0, options.findIndex((o) => o.value === value)), filter: "", pick };
  }

  private edit(title: string, value: string, done: (value: string) => void) {
    this.editor = { title, field: new TextField(value), done };
  }

  private matches = (p: Picker) => p.options.filter((o) => o.label.toLowerCase().includes(p.filter.toLowerCase()));

  private pickerKey(picker: Picker, text: string | undefined, key: Key) {
    const matches = this.matches(picker);
    if (key.name === "escape") this.picker = undefined;
    else if (key.name === "up") picker.index = (picker.index + matches.length - 1) % (matches.length || 1);
    else if (key.name === "down") picker.index = (picker.index + 1) % (matches.length || 1);
    else if (key.name === "return" || key.name === "enter") {
      const choice = matches[picker.index];
      if (!choice) return;
      this.picker = undefined;
      picker.pick(choice.value);
    } else {
      const typed = key.ctrl || key.meta ? "" : clean(text ?? "");
      if (key.name === "backspace") picker.filter = picker.filter.slice(0, -1);
      else if (typed) picker.filter += typed;
      else return;
      picker.index = 0;
    }
  }

  private editorKey(editor: Editor, text: string | undefined, key: Key) {
    if (key.name === "escape") this.editor = undefined;
    else if (key.name === "return" || key.name === "enter") {
      this.editor = undefined;
      editor.done(editor.field.value.trim());
    } else editor.field.key(text, key);
  }

  private start() {
    const topic = this.topic.value.trim();
    if (!topic) {
      this.row = 0;
      this.message = "Type a topic first";
      return;
    }
    const agents = this.named;
    this.result = { topic, language: this.language, agents, maxRounds: this.maxRounds, rule: this.rule, web: this.web, moderatorId: agents[this.moderator]!.id };
  }

  render(columns: number, height: number): string[] {
    const max = Math.min(columns - 1, 110);
    const header = [paint("bold", "CONSENSUS") + "  " + paint("dim", truncate(this.status, Math.max(1, max - 11))), ""];
    const hint = this.message
      || (this.picker ? "↑↓ move   type to filter   enter choose   esc back"
        : this.editor ? "enter save   esc cancel"
        : this.current === "topic" ? "type your topic   ↑↓ move   ctrl+c quit"
        : this.agentIndex >= 0 ? "←→ column   enter change   a add   x remove   ↑↓ move   ctrl+c quit"
        : this.current === "add" || this.current === "start" ? "enter select   ↑↓ move   ctrl+c quit"
        : "←→ change   enter list   ↑↓ move   ctrl+c quit");
    const footer = ["", paint(this.message ? "yellow" : "dim", truncate(hint, max))];
    const room = Math.max(1, height - header.length - footer.length);
    const body = this.picker ? this.renderPicker(this.picker, max, room)
      : this.editor ? [paint("bold", truncate(this.editor.title, max)), "", ...this.editor.field.render(max, Math.max(1, room - 2), true)]
      : this.renderForm(max, room);
    return [...header, ...body, ...footer].slice(0, height);
  }

  private renderPicker(picker: Picker, max: number, room: number): string[] {
    const matches = this.matches(picker);
    const visible = Math.max(1, room - 2);
    const from = Math.max(0, Math.min(picker.index - Math.floor(visible / 2), matches.length - visible));
    const labels = Math.min(Math.floor(max / 2), Math.max(0, ...picker.options.map((o) => width(o.label))));
    const lines = matches.slice(from, from + visible).map((o, i) => {
      const selected = from + i === picker.index;
      const line = `${selected ? "›" : " "} ${pad(o.label, labels)}  `;
      const hint = truncate(o.hint ?? "", Math.max(1, max - labels - 4));
      return selected ? paint(["bold", "cyan"], line) + hint : line + paint("dim", hint);
    });
    return [paint("bold", picker.title) + (picker.filter ? `  ${paint("cyan", picker.filter + "█")}` : ""), "", ...(lines.length ? lines : [paint("dim", "  no matches")])];
  }

  private renderForm(max: number, room: number): string[] {
    const lines: string[] = [];
    let focus = 0;
    const cell = (text: string, focused: boolean, style?: Style) => (focused ? paint("inverse", text) : style ? paint(style, text) : text);
    const at = (row: string) => {
      const focused = this.current === row;
      if (focused) focus = lines.length;
      return focused;
    };
    const heading = (text: string) => paint("bold", text);

    const topicFocused = at("topic");
    lines.push(heading("Topic"));
    const topic = this.topic.value || topicFocused ? this.topic.render(max - 2, 3, topicFocused) : [paint("dim", "What should they debate?")];
    lines.push(...topic.map((line) => `${topicFocused ? paint("cyan", "›") : " "} ${line}`), "");

    const agents = this.named;
    const free = max - 16; // row prefix, gaps between columns, and the reasoning column
    const share = (part: number, limit: number) => Math.max(1, Math.min(limit, Math.floor(free * part)));
    const sizes = [share(0.42, 28), 9, share(0.25, 18), share(0.33, 24)];
    lines.push(heading(`Agents ${this.agents.length}/${MAX_AGENTS}`), paint("dim", truncate("    " + COLUMNS.map((c, i) => pad(c, sizes[i]!)).join(" "), max)));
    for (const [i, agent] of this.agents.entries()) {
      const focused = at(`agent:${i}`);
      const persona = Object.entries(PERSONAS).find(([, v]) => v === agent.persona)?.[0] ?? agent.persona ?? "none";
      const values = [`${PROVIDER_NAMES[agent.model.provider].padEnd(6)}  ${agent.model.name}`, agent.effort ?? "n/a", persona, agents[i]!.name];
      lines.push(`${focused ? paint("cyan", "›") : " "} ${i + 1} ` + values.map((v, c) =>
        cell(pad(v, sizes[c]!), focused && this.column === c, c === 0 ? ({ claude: "yellow", codex: "green", gemini: "blue" } as const)[agent.model.provider] : undefined)).join(" "));
    }
    if (this.agents.length < MAX_AGENTS) {
      const focused = at("add");
      lines.push(`${focused ? paint("cyan", "›") : " "} ${cell("+ add agent", focused, "dim")}`);
    }
    lines.push("", heading("Debate"));
    for (const [row, setting] of Object.entries(this.settings())) {
      const focused = at(row);
      const option = setting.options.find((o) => o.value === setting.value)!;
      const label = ` ${truncate(option.label, 24)} `;
      const hint = truncate(option.hint ?? "", Math.max(1, max - 44));
      lines.push(`${focused ? paint("cyan", "›") : " "} ${pad(setting.title, 12)}${cell(focused ? `‹${label}›` : ` ${label} `, focused)}  ${paint("dim", hint)}`);
    }
    lines.push("");
    const startFocused = at("start");
    lines.push(`${startFocused ? paint("cyan", "›") : " "} ${cell(" Start debate ", startFocused, ["bold", "green"])}  ${paint("dim", truncate(`${usage(this.agents.length, this.maxRounds)}, from your plan limits`, Math.max(1, max - 20)))}`);

    // On short terminals, scroll to keep the focused row visible.
    const from = Math.max(0, Math.min(focus - Math.floor(room / 2), lines.length - room));
    return lines.slice(from, from + room);
  }
}

export async function configure(models: Model[], connections: Connection[]): Promise<DebateConfig> {
  const status = connections.map((c) => `${c.state === "ready" ? "✓" : "✗"} ${c.label} ${c.detail}`).join("   ");
  const form = new Form(models, status, loadSetup());
  let screen: Screen | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      screen = openScreen((columns, rows) => form.render(columns, rows), (text, key) => {
        try {
          form.key(text, key);
          if (form.result || form.cancelled) resolve();
        } catch (e) {
          reject(e);
        }
      });
    });
  } finally {
    screen?.close();
  }
  if (!form.result) throw new Cancelled();
  saveSetup(form.save());
  return form.result;
}
