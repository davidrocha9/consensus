import { useEffect, useRef, useState } from "preact/hooks";
import { OUTCOMES } from "../../src/options.ts";
import type { Outcome } from "../../src/types.ts";
import type { Match, Past } from "../api.ts";
import { api, reason } from "./bridge.ts";
import { useSlide } from "./controls.tsx";
import { Icon, type IconName } from "./icon.tsx";
import { groupPast } from "./view.ts";

const when = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

const OUTCOME_ICONS: Record<Outcome, IconName> = { consensus: "yes", "no-consensus": "none", "ended-by-user": "finish", stopped: "stopped" };

interface Props {
  hidden: boolean;
  collapse: () => void;
  past: Past[];
  shownId?: string;
  runningId?: string;
  refresh: () => void;
  open: (id: string) => void;
  removed: (id: string) => void;
  newDebate: () => void;
  onNew: boolean;
  /** Missing while a debate runs. */
  demo?: () => void;
  runningDemo?: () => void;
  onDemo: boolean;
  problem: string;
  setProblem: (text: string) => void;
}

export function Sidebar({ hidden, collapse, past, shownId, runningId, refresh, open, removed, newDebate, onNew, demo, runningDemo, onDemo, problem, setProblem }: Props) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>();
  const [archive, setArchive] = useState(false);
  const [renaming, setRenaming] = useState<string>();
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!query.trim()) return setMatches(undefined);
    let stale = false;
    const timer = setTimeout(() => api.search(query).then((found) => stale || setMatches(found), (e) => setProblem(reason(e))), 120);
    return () => ((stale = true), clearTimeout(timer));
  }, [query, past]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === "f" || e.key === "k") search.current?.select();
      else if (e.key === "n") newDebate();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const act = async (d: Past) => {
    setProblem("");
    try {
      const action = await api.menu({ pinned: d.pinned, archived: d.archived }, d.id === runningId);
      if (action === "rename") return setRenaming(d.id);
      if (action === "reveal") return await api.reveal(d.id);
      if (action === "pin") await api.label(d.id, { pinned: !d.pinned });
      else if (action === "archive") await api.label(d.id, { archived: !d.archived });
      else if (action === "delete" && (await api.remove(d.id))) removed(d.id);
      else return;
      refresh();
    } catch (e) {
      setProblem(reason(e));
    }
  };
  const rename = async (d: Past, title: string) => {
    setRenaming(undefined);
    if (title.trim() === (d.title ?? d.topic)) return;
    try {
      await api.label(d.id, { title: title.trim() === d.topic ? "" : title });
      refresh();
    } catch (e) {
      setProblem(reason(e));
    }
  };

  const archived = past.filter((d) => d.archived);
  const showArchive = archive && archived.length > 0;
  const groups = matches
    ? [{ name: matches.length === 1 ? "1 result" : `${matches.length} results`, items: past.filter((d) => matches.some((m) => m.id === d.id)) }]
    : showArchive ? [{ name: "Archived", items: archived }] : groupPast(past.filter((d) => !d.archived));

  const list = useRef<HTMLElement>(null);
  useSlide(list, groups.flatMap((g) => g.items.map((d) => d.id)).join());

  const row = (d: Past) => {
    if (renaming === d.id) return <li key={d.id}><Rename value={d.title ?? d.topic} done={(title) => void rename(d, title)} cancel={() => setRenaming(undefined)} /></li>;
    const snippet = matches?.find((m) => m.id === d.id)?.snippet;
    const name = d.title ?? d.topic;
    const running = d.id === runningId;
    const status = running ? "Running" : d.outcome ? OUTCOMES[d.outcome] : "Interrupted";
    return (
      <li key={d.id} data-slide={d.id} onContextMenu={(e) => (e.preventDefault(), void act(d))}>
        <button class="item" aria-current={shownId === d.id ? "page" : undefined} title={`${name}\n${status}, ${when(d.at)}`} onClick={() => open(d.id)}>
          <Icon name={running ? "busy" : d.outcome ? OUTCOME_ICONS[d.outcome] : "alert"} label={status} />
          <span>{name}{snippet && <small>{snippet}</small>}{matches && d.archived && <small>Archived</small>}</span>
        </button>
        <button class="more" aria-label={`Options for ${name}`} aria-haspopup="menu" title="Options" onClick={() => void act(d)}><Icon name="more" /></button>
      </li>
    );
  };

  return (
    <aside ref={list} inert={hidden}>
      <div class="drag" />
      <button class="toggle" aria-label="Hide sidebar" title="Hide sidebar (⌘B)" onClick={collapse}><Icon name="sidebar" size={18} /></button>
      <button aria-current={onNew ? "page" : undefined} title="New debate (⌘N)" onClick={newDebate}><Icon name="compose" />New debate</button>
      {runningDemo && <button aria-current={onDemo ? "page" : undefined} onClick={runningDemo}><Icon name="busy" />Demo, running</button>}
      <label class="search" title="Search (⌘F)"><Icon name="search" /><input ref={search} type="search" aria-label="Search debates" placeholder="Search" value={query}
        onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={(e) => e.key === "Escape" && setQuery("")} /></label>
      <nav aria-label="Debates">
        {groups.map(({ name, items }) => <section key={name}><h2>{name}</h2><ul>{items.map(row)}</ul></section>)}
        {matches?.length === 0 && <p class="empty">Nothing matches “{query.trim()}”.</p>}
        {!matches && !groups.length && <p class="empty">{past.length ? "All debates are archived." : "Your debates will be listed here."}</p>}
      </nav>
      {problem && <p class="notice error" role="alert"><Icon name="alert" />{problem}</p>}
      {archived.length > 0 && !matches && <button onClick={() => setArchive(!showArchive)}><Icon name={showArchive ? "back" : "archive"} />{showArchive ? "Back to debates" : `Archived (${archived.length})`}</button>}
      {demo && <button onClick={demo}><Icon name="play" />Watch the demo</button>}
    </aside>
  );
}

function Rename({ value, done, cancel }: { value: string; done: (title: string) => void; cancel: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false); // removing the focused field also blurs it
  useEffect(() => input.current?.select(), []);
  const settle = (act: () => void) => {
    if (settled.current) return;
    settled.current = true;
    act();
  };
  return <input ref={input} aria-label="Debate title" defaultValue={value} maxLength={200}
    onBlur={(e) => { const title = e.currentTarget.value; settle(() => done(title)); }}
    onKeyDown={(e) => {
      const title = e.currentTarget.value;
      e.stopPropagation(); // arrows move the cursor, not the debate step
      if (e.key === "Enter" && !e.isComposing) settle(() => done(title));
      else if (e.key === "Escape") settle(cancel);
    }} />;
}
