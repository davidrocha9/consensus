import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Setup } from "../../src/last-setup.ts";
import { defaultEffort, LANGUAGES, LOGIN, MAX_AGENTS, MIN_AGENTS, nameAgents, PERSONAS, PROVIDER_NAMES, ROUNDS, RULES, usage, type SetupAgent } from "../../src/options.ts";
import { characterAt, PLATES } from "../../src/scene.ts";
import type { Connection, Model, ProviderId } from "../../src/types.ts";
import type { FileInfo, Files } from "../api.ts";
import { api, reason } from "./bridge.ts";
import { Choice, Menu, Picker, useSlide } from "./controls.tsx";
import { Icon } from "./icon.tsx";
import { Sprite } from "./stage.tsx";

/** Survives switching to a past debate and back. */
export interface Draft { topic: string; setup?: Setup; files: FileInfo[]; errors: string[] }

const agentFor = (model: Model): SetupAgent => ({ provider: model.provider, model: model.id, effort: defaultEffort(model) });

export function initialSetup(saved: Partial<Setup>, models: Model[]): Setup | undefined {
  const firsts = [...new Set(models.map((m) => m.provider))].map((id) => models.find((m) => m.provider === id)!);
  if (!firsts.length) return undefined;
  return {
    agents: saved.agents ?? [0, 1, 2].map((i) => agentFor(firsts[i % firsts.length]!)),
    language: saved.language, maxRounds: saved.maxRounds ?? 0, rule: saved.rule ?? "unanimous", web: saved.web ?? true, moderator: saved.moderator ?? 0,
  };
}

interface Props {
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
  connections?: Connection[];
  connectError?: string;
  reconnect: () => Promise<void>;
  busy: boolean;
}

export function SetupPage({ draft, update, connections, connectError, reconnect, busy }: Props) {
  const { topic, setup, files, errors } = draft;
  const [error, setError] = useState("");
  const [working, setWorking] = useState<"starting" | "reading">();
  const models = connections?.flatMap((c) => c.models) ?? [];
  const change = (patch: Partial<Setup>) => update({ setup: { ...setup!, ...patch } });
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);

  const start = async () => {
    if (!setup || working || busy) return;
    if (!topic.trim()) {
      setError("Type a topic first.");
      return input.current?.focus();
    }
    setError("");
    setWorking("starting");
    try {
      await api.start(topic, setup);
    } catch (e) {
      setError(reason(e));
    } finally {
      setWorking(undefined);
    }
  };
  const setFiles = async (change: Promise<Files>) => {
    setWorking("reading");
    try {
      update(await change);
    } catch (e) {
      update({ errors: [reason(e)] });
    } finally {
      setWorking(undefined);
    }
  };

  return (
    <div class="setup">
      <form onSubmit={(e) => (e.preventDefault(), void start())}>
        <h1>What should they debate?</h1>

        <div class="composer">
          {files.length > 0 && (
            <ul class="attached" aria-label="Attached files">
              {files.map((f) => (
                <li key={f.name} title={`${f.name}, ${tokens(f.characters)}`}>
                  <Icon name="file" /><span>{f.name}</span>
                  <button type="button" class="bare" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => void setFiles(api.removeFile(f.name))}><Icon name="close" size={14} /></button>
                </li>
              ))}
            </ul>
          )}
          <textarea ref={input} rows={3} aria-label="Topic" value={topic} placeholder="Ask a question or describe a decision"
            onInput={(e) => (setError(""), update({ topic: e.currentTarget.value }))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) (e.preventDefault(), void start());
            }} />
          <div class="tools">
            <button type="button" class="bare" disabled={working === "reading"} onClick={() => void setFiles(api.chooseFiles())}
              title="Text, code, CSV, PDF or Word. You can also drop files on the window.">
              <Icon name={working === "reading" ? "busy" : "attach"} />{working === "reading" ? "Reading" : "Files"}
            </button>
            {setup && (
              <button type="button" class="bare" aria-pressed={setup.web} onClick={() => change({ web: !setup.web })}
                title={setup.web ? "Agents can search the web and read pages" : "Agents use only what they know and your files"}>
                <Icon name="web" />Web {setup.web ? "on" : "off"}
              </button>
            )}
            {setup && <Rules setup={setup} models={models} change={change} />}
            <button class="primary" disabled={!setup || Boolean(working) || busy} title="Start debate (Return)">
              {working === "starting" ? "Starting" : "Start"}<Icon name={working === "starting" ? "busy" : "send"} />
            </button>
          </div>
        </div>

        {[...errors, ...(error ? [error] : [])].map((e) => <p key={e} class="notice error" role="alert"><Icon name="alert" />{e}</p>)}
        <Accounts connections={connections} error={connectError} reconnect={reconnect} />
        {setup && <Lineup setup={setup} models={models} change={change} />}
        <p class="hint" role="status">{hint(files, setup, busy)}</p>
      </form>
    </div>
  );
}

function hint(files: FileInfo[], setup: Setup | undefined, busy: boolean): string {
  if (busy) return "A debate is running. You can start this one when it ends.";
  if (!setup) return "";
  const calls = `Uses ${usage(setup.agents.length, setup.maxRounds)} from your plans.`;
  if (!files.length) return calls;
  const sent = `${calls} File text (${tokens(files.reduce((n, f) => n + f.characters, 0))}) goes to every agent's provider on each turn.`;
  return setup.web ? `${sent} Turn the web off for confidential files: agents are told not to search for their contents, but that is not a guarantee.` : sent;
}

const tokens = (characters: number) => {
  const n = Math.ceil(characters / 4);
  return n < 1000 ? "under 1k tokens" : `about ${Math.round(n / 1000)}k tokens`;
};

/** Silent when every account is fine. One that is not installed is only mentioned quietly once another works. */
function Accounts({ connections, error, reconnect }: { connections?: Connection[]; error?: string; reconnect: () => Promise<void> }) {
  const [working, setWorking] = useState("");
  const [problem, setProblem] = useState("");
  const retry = async (label: string, before?: () => Promise<void>) => {
    setWorking(label);
    setProblem("");
    try {
      await before?.();
      await reconnect();
    } catch (e) {
      setProblem(reason(e));
    } finally {
      setWorking("");
    }
  };
  if (error) return <p class="notice error" role="alert"><Icon name="alert" />{error}<button type="button" onClick={() => void reconnect()}><Icon name="retry" />Try again</button></p>;
  if (!connections) return <p class="notice muted" role="status"><Icon name="busy" />Finding your Claude, Codex and Gemini models</p>;
  const quiet = (c: Connection) => c.state === "missing" && connections.some((other) => other.state === "ready");
  return (
    <>
      {connections.filter((c) => c.state !== "ready" || c.metered).map((c) => (
        <p key={c.provider} class={quiet(c) ? "notice muted" : "notice warn"}>
          <Icon name={quiet(c) ? "add" : "warning"} /><span>{c.label}: {c.detail}</span>
          {c.state === "signed-out" && (
            <button type="button" disabled={Boolean(working)} onClick={() => void retry(c.label, () => api.signIn(c.provider))}>
              <Icon name={working === c.label ? "busy" : "signIn"} />{working === c.label ? "Finish in your browser" : "Sign in"}
            </button>
          )}
          {c.state === "missing" && <button type="button" onClick={() => void api.openLink(LOGIN[c.provider].install)}><Icon name="install" />How to install</button>}
          {(c.state === "missing" || c.state === "error") && <button type="button" disabled={Boolean(working)} onClick={() => void retry("check")}><Icon name="retry" />Check again</button>}
        </p>
      ))}
      {problem && <p class="notice error" role="alert"><Icon name="alert" />{problem}</p>}
    </>
  );
}

interface PartProps { setup: Setup; models: Model[]; change: (patch: Partial<Setup>) => void }

const PERSONA_ITEMS = ["none", ...Object.keys(PERSONAS), "custom"].map((value) => ({ value, label: value }));
/** The list below already names the persona, so only its instructions are shown. */
const explain = (persona: string) => (persona === "none" ? "Argues from its own judgment." : PERSONAS[persona]?.replace(/^[^.]*\. /, ""));

function Lineup({ setup, models, change }: PartProps) {
  const { agents } = setup;
  const names = nameAgents(agents, models);
  // Agents have no identity of their own, so removing one needs keys to tell which chip leaves.
  const keys = useRef<number[]>([]);
  const fresh = useRef(0);
  while (keys.current.length < agents.length) keys.current.push(fresh.current++);
  keys.current.length = agents.length;
  const list = useRef<HTMLUListElement>(null);
  useSlide(list, keys.current.join());

  const edit = (i: number, patch: Partial<SetupAgent>) => change({ agents: agents.map((a, at) => (at === i ? { ...a, ...patch } : a)) });
  const remove = (i: number) => {
    document.getElementById(`agent-${keys.current[i]}`)?.hidePopover();
    keys.current.splice(i, 1);
    change({
      agents: agents.filter((_, at) => at !== i),
      moderator: setup.moderator === i ? 0 : setup.moderator > i ? setup.moderator - 1 : setup.moderator,
    });
  };
  const add = () => change({ agents: [...agents, agentFor(models.find((m) => m.provider !== agents.at(-1)!.provider) ?? models[0]!)] });
  const modelItems = (Object.keys(PROVIDER_NAMES) as ProviderId[]).flatMap((provider) => models.filter((m) => m.provider === provider)
    .map((m) => ({ value: `${provider}:${m.id}`, label: m.name, note: m.description, group: PROVIDER_NAMES[provider] })));
  return (
    <ul ref={list} class="lineup" aria-label="Agents">
      {agents.map((agent, i) => {
        const key = keys.current[i]!;
        const model = models.find((m) => m.provider === agent.provider && m.id === agent.model)!;
        const persona = agent.persona === undefined ? "none" : Object.entries(PERSONAS).find(([, text]) => text === agent.persona)?.[0] ?? "custom";
        const details = [agent.name && model.name, agent.effort, persona !== "none" && persona].filter(Boolean).join(", ");
        const sprite = <Sprite kind={characterAt(i)} color={PLATES[i % PLATES.length]!} />;
        const few = agents.length <= MIN_AGENTS;
        return (
          <li key={key} data-slide={key}>
            <Menu id={`agent-${key}`} className="chip" title={`Edit ${names[i]!.name}`}
              label={<>{sprite}<span>{names[i]!.name}</span>{details && <small>{details}</small>}</>}>
              <div class="panel-head">
                {sprite}
                <input aria-label="Name" title="Rename" value={agent.name ?? ""} placeholder={model.name} maxLength={40}
                  onInput={(e) => edit(i, { name: e.currentTarget.value.trim() ? e.currentTarget.value : undefined })} />
                <button type="button" class="bare danger" disabled={few} onClick={() => remove(i)} aria-label={`Remove ${names[i]!.name}`}
                  title={few ? `A debate needs at least ${MIN_AGENTS} agents` : "Remove agent"}><Icon name="remove" /></button>
              </div>
              <Field name="Model">
                <Picker label="Model" value={`${agent.provider}:${agent.model}`} items={modelItems} change={(value) => {
                  const next = models.find((m) => `${m.provider}:${m.id}` === value)!;
                  edit(i, { provider: next.provider, model: next.id, effort: next.efforts.some((x) => x.id === agent.effort) ? agent.effort : defaultEffort(next) });
                }} />
              </Field>
              {model.efforts.length > 0 && (
                <Field name="Reasoning">
                  <Choice look="segments" label="Reasoning" value={agent.effort ?? ""} items={model.efforts.map((x) => ({ value: x.id, label: x.id, note: x.description }))}
                    change={(effort) => edit(i, { effort })} />
                </Field>
              )}
              <Field name="Persona">
                <Choice look="pills" label="Persona" value={persona} items={PERSONA_ITEMS}
                  change={(value) => edit(i, { persona: value === "none" ? undefined : value === "custom" ? "" : PERSONAS[value] })} />
                {persona === "custom"
                  ? <input aria-label="Perspective" value={agent.persona} placeholder="For example: a cautious CFO" onInput={(e) => edit(i, { persona: e.currentTarget.value })} />
                  : <p key={persona} class="explain">{explain(persona)}</p>}
              </Field>
            </Menu>
          </li>
        );
      })}
      {agents.length < MAX_AGENTS && <li key="add" data-slide="add"><button type="button" class="chip add" onClick={add}><Icon name="add" />Add agent</button></li>}
    </ul>
  );
}

const Field = ({ name, children }: { name: string; children: ComponentChildren }) => <div class="field"><span aria-hidden="true">{name}</span>{children}</div>;

const RULE_ITEMS = RULES.map((r) => ({ value: r.value, label: r.value === "unanimous" ? "Everyone agrees" : "Most agree", note: r.hint }));
const ROUND_ITEMS = ROUNDS.map((n) => ({ value: n, label: n ? `${n} ${n === 1 ? "round" : "rounds"}` : "No limit" }));
const LANGUAGE_ITEMS = LANGUAGES.map((l) => ({ value: l.value, label: l.value ? l.label : "Same as the topic" }));

function Rules({ setup, models, change }: PartProps) {
  const summary = `${setup.rule === "unanimous" ? "Unanimous" : "Majority"}, ${setup.maxRounds ? `${setup.maxRounds} ${setup.maxRounds === 1 ? "round" : "rounds"}` : "no round limit"}`;
  return (
    <Menu id="rules" className="bare" title="Debate rules" label={<><Icon name="rules" />{summary}</>}>
      <Field name="Ends when"><Choice look="segments" label="Ends when" value={setup.rule} items={RULE_ITEMS} change={(rule) => change({ rule })} /></Field>
      <Field name="Round limit"><Picker label="Round limit" value={setup.maxRounds} items={ROUND_ITEMS} change={(maxRounds) => change({ maxRounds })} /></Field>
      <Field name="Language"><Picker label="Language" value={setup.language} items={LANGUAGE_ITEMS} change={(language) => change({ language })} /></Field>
      <Field name="Moderator"><Picker label="Moderator" value={setup.moderator} items={nameAgents(setup.agents, models).map((a, value) => ({ value, label: `${a.name}'s model` }))} change={(moderator) => change({ moderator })} /></Field>
    </Menu>
  );
}
