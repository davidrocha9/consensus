import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { clock, OUTCOMES } from "../../src/options.ts";
import { characterAt, PLATES } from "../../src/scene.ts";
import type { Performer } from "../../src/seat.ts";
import { MODERATOR, type FailureChoice } from "../../src/types.ts";
import { api } from "./bridge.ts";
import { Picker } from "./controls.tsx";
import { Icon, type IconName } from "./icon.tsx";
import { Link, Prose } from "./prose.tsx";
import { parseReport, sourcesIn, splitAnswer } from "./report.ts";
import { Sprite, Stage, type StageSize } from "./stage.tsx";
import type { DebateView, Message, Round } from "./view.ts";

const roundName = (round: number) => (round ? `Round ${round}` : "Opening");

/** Scrolls only the given pane. The browser's own scrollIntoView also moves the window around it. */
function reveal(pane: HTMLElement, item: Element, toTop: boolean) {
  const [outer, inner] = [pane.getBoundingClientRect(), item.getBoundingClientRect()];
  if (toTop) pane.scrollTop += inner.top - outer.top - 16;
  else if (inner.top < outer.top) pane.scrollTop += inner.top - outer.top - 8;
  else if (inner.bottom > outer.bottom) pane.scrollTop += inner.bottom - outer.bottom + 8;
}

/** What the reading pane shows. It only changes when the reader asks. */
type Place = { id: string; at: number | "result" };

function activity(view: DebateView): string {
  if (view.broken) return "Interrupted";
  if (view.outcome) return OUTCOMES[view.outcome];
  if (view.failure) return `${view.find(view.failure.agentId).name} needs your help`;
  if (view.waiting) return "Waiting for your thoughts";
  const working = view.agents.filter((a) => a.startedAt).length;
  if (view.paused) return working || view.moderator.startedAt ? "Pausing once current turns finish" : "Paused";
  const left = working && working < view.agents.filter((a) => !a.dropped).length ? `, ${working} to go` : "";
  return {
    opening: `Writing opening views${left}`, discussion: `Thinking independently${left}`,
    check: "Moderator is checking for agreement", report: "Moderator is writing the report",
  }[view.phase.phase];
}

function firstPlace(view: DebateView): Place | undefined {
  const { latest } = view;
  const id = view.agents.find((a) => latest?.messages.has(a.id))?.id;
  if (view.done && view.hasResult) return { id: id ?? view.agents[0]!.id, at: "result" };
  return id && latest ? { id, at: latest.round } : undefined;
}

const savedStage = () => {
  const saved = localStorage.getItem("stage");
  return saved === "large" || saved === "hidden" ? saved : "small";
};
const STAGES: { value: StageSize; label: string }[] = [{ value: "small", label: "Small stage" }, { value: "large", label: "Large stage" }, { value: "hidden", label: "No stage" }];

export function DebatePage({ view, live, title }: { view: DebateView; live: boolean; title?: string }) {
  const [chosen, setPlace] = useState<Place>();
  const place = chosen ?? firstPlace(view);
  // While following, the list on the left moves on to each new round; the text being read stays put.
  const [following, setFollowing] = useState(true);
  const [all, setAll] = useState(false);
  const [stage, setStage] = useState<StageSize>(savedStage);
  const [, redraw] = useState(0);
  const reader = useRef<HTMLDivElement>(null);
  const tabbed = useRef(false);

  const newest = view.latest?.round ?? 0;
  const boardFor = (at: Place["at"] | undefined, follow: boolean) => (at !== undefined && at !== "result" && !follow ? at : newest);
  const board = boardFor(place?.at, following);

  // Keys can repeat faster than the page redraws, so each step starts from here rather than from the last drawing.
  const now = useRef({ place, board });
  now.current = { place, board };
  const go = (next: Place) => {
    const follow = next.at === "result" || next.at === newest;
    now.current = { place: next, board: boardFor(next.at, follow) };
    setPlace(next);
    setFollowing(follow);
  };
  const pickAgent = (id: string) => go({ id, at: now.current.board });
  const pickTab = (at: Place["at"]) => go({ id: now.current.place?.id ?? view.agents[0]!.id, at });

  useEffect(() => {
    if (!chosen && place) setPlace(place); // keep the first answer open once it is on screen
    if (place && view.markSeen(place.at === "result" ? "result" : { id: place.id, rounds: all ? view.rounds.map((r) => r.round) : [place.at] })) redraw((n) => n + 1);
  });
  useEffect(() => {
    const section = all && place?.at !== "result" ? reader.current?.querySelector(`[data-round="${place?.at}"]`) : undefined;
    if (section) reveal(reader.current!, section, true);
    else reader.current?.scrollTo(0, 0);
  }, [place?.id, place?.at, all]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { target } = e;
      const { place, board } = now.current;
      if (e.metaKey || e.ctrlKey || e.altKey || !place || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (e.key === "Tab") tabbed.current = true;
      // Space presses a button reached with Tab, but not one that merely kept focus after a click.
      const space = e.key === " " && !(tabbed.current && (target as Element).closest("button, summary"));
      const page = (by: number) => reader.current?.scrollBy({ top: by * reader.current.clientHeight * 0.85 });
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const ids = [...view.agents.map((a) => a.id), MODERATOR];
        const next = ids[place.at === "result" ? (e.key === "ArrowDown" ? 0 : ids.length - 1) : ids.indexOf(place.id) + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) pickAgent(next);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const tabs: Place["at"][] = [...view.rounds.map((r) => r.round), ...(view.hasResult ? ["result" as const] : [])];
        const next = tabs[tabs.indexOf(place.at === "result" ? "result" : board) + (e.key === "ArrowRight" ? 1 : -1)];
        if (next !== undefined) pickTab(next);
      } else if (e.key === "PageDown" || (space && !e.shiftKey)) page(1);
      else if (e.key === "PageUp" || (space && e.shiftKey)) page(-1);
      else return;
      e.preventDefault();
    };
    const onPointer = () => (tabbed.current = false);
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onPointer, true);
    return () => (removeEventListener("keydown", onKey), removeEventListener("pointerdown", onPointer, true));
  });

  const files = view.config.files?.map((f) => f.name) ?? [];
  const about = [title && view.config.topic, files.length && `Read by every agent: ${files.join(", ")}`].filter(Boolean).join("  ·  ");
  const tab = place?.at === "result" ? "result" : board;
  return (
    <article class={`debate stage-${stage}`}>
      <Stage view={view} size={stage} pick={pickAgent} />
      <header>
        <h1 title={title ?? view.config.topic}>{title ?? view.config.topic}</h1>
        {about && <p class="muted" title={about}>{files.length > 0 && <Icon name="file" size={14} />}{about}</p>}
      </header>
      <div class="tabs">
        <nav aria-label="Rounds">
          {view.rounds.map(({ round, tally }) => (
            <button key={round} aria-current={tab === round ? "step" : undefined} onClick={() => pickTab(round)}>
              {roundName(round)}{tally && <small title={`${tally.accepted} of ${tally.total} aligned`}>{tally.accepted}/{tally.total}</small>}
            </button>
          ))}
          {view.hasResult && <button aria-current={tab === "result" ? "step" : undefined} onClick={() => pickTab("result")}>Result{view.resultIsNew && <Dot />}</button>}
        </nav>
        <Picker label="Stage size" icon="stage" className="bare" value={stage} items={STAGES} change={(size) => (localStorage.setItem("stage", size), setStage(size))} />
      </div>
      <div class="split">
        <Board view={view} round={board} selected={place?.at === "result" ? undefined : place?.id} pick={pickAgent} />
        <section class="reader" aria-label="Reading">
          {place && <Next view={view} place={place} all={all} go={go} />}
          <div class="scroll" ref={reader}>
            {view.broken && <p class="error">{view.broken}</p>}
            {!place ? !view.broken && <p class="muted">{view.done ? "This debate was stopped before anyone answered." : "The first answer opens here."}</p>
              : place.at === "result" ? <Result view={view} files={files} />
                : <Answers view={view} id={place.id} round={place.at} all={all} setAll={setAll} files={files} />}
          </div>
        </section>
      </div>
      {view.failure && live && <FailureBar view={view} />}
      {view.waiting && live && <CommentBar key={newest} view={view} />}
      <footer class="bar"><Status view={view} live={live} /></footer>
    </article>
  );
}

const Verdict = ({ agrees }: { agrees: boolean }) => <><Icon name={agrees ? "yes" : "no"} size={14} /><span class="word">{agrees ? "aligned" : "not aligned"}</span></>;

const Dot = () => <span class="dot"><span class="hidden">new</span></span>;

/** Offers what arrived elsewhere, instead of moving the reader there. */
function Next({ view, place, all, go }: { view: DebateView; place: Place; all: boolean; go: (place: Place) => void }) {
  const newest = view.latest?.round ?? 0;
  if (view.resultIsNew && place.at !== "result") {
    return <button class="next" onClick={() => go({ id: place.id, at: "result" })}>{view.done ? "The debate is over. Read the result" : "The moderator is writing the report. Read along"}<Icon name="next" /></button>;
  }
  if (place.at === "result" || all || place.at === newest || !view.isNew(place.id, newest)) return null;
  const name = view.find(place.id).name;
  return <button class="next" onClick={() => go({ id: place.id, at: newest })}>{name} {place.id === MODERATOR ? "checked" : "answered in"} {roundName(newest)}. Go there<Icon name="next" /></button>;
}

/** Where everyone stands in one round, small enough to see at a glance. */
function Board({ view, round, selected, pick }: { view: DebateView; round: number; selected?: string; pick: (id: string) => void }) {
  const found = view.rounds.find((r) => r.round === round);
  const current = round === (view.latest?.round ?? 0);
  const row = (performer: Performer, sprite: ComponentChildren, status: ComponentChildren, text: ComponentChildren) => (
    <li key={performer.id}>
      <button aria-current={selected === performer.id ? "true" : undefined} onClick={() => pick(performer.id)}>
        {sprite}
        <span class="who"><strong>{performer.name}</strong>{view.isNew(performer.id, round) && <Dot />}<small>{status}</small></span>
        {text}
      </button>
    </li>
  );
  const { moderator } = view;
  const check = found?.check;
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const row = list.current?.querySelector("[aria-current]");
    if (row) reveal(list.current!, row, false);
  }, [selected]);
  return (
    <ul ref={list} class="board" aria-label={`Positions, ${roundName(round)}`}>
      {view.agents.map((agent, i) => {
        const message = found?.messages.get(agent.id);
        const last = message ?? view.lastWord(agent.id, round);
        const verdict = check?.agents.find((a) => a.agentId === agent.id);
        const busy = current && agent.startedAt !== undefined;
        const status = view.failure?.agentId === agent.id ? <span class="no"><Icon name="warning" size={14} />needs help</span>
          : busy ? <span><Icon name={agent.lookup ? "search" : "busy"} size={14} />{agent.lookup ? "searching" : "thinking"}</span>
            : !message ? (agent.dropped ? "left the debate" : "")
              : <>
                {message.revised && round > 0 && <span class="changed" title="Changed position"><Icon name="changed" size={14} />changed</span>}
                {verdict && <span class={verdict.agrees ? "yes" : "no"} title={verdict.note}><Verdict agrees={verdict.agrees} /></span>}
              </>;
        return row(agent, <Sprite kind={characterAt(i)} color={PLATES[i % PLATES.length]!} />, status,
          <span key={last?.position} class={message ? "position" : "position muted"} title={last?.position}>{last?.position ?? (busy ? "Writing an opening view" : "No position yet")}</span>);
      })}
      {row(moderator, <Sprite kind="host" color={[240, 240, 245]} />,
        found?.tally ? `${found.tally.accepted} of ${found.tally.total} aligned` : current && moderator.startedAt !== undefined ? <span><Icon name="busy" size={14} />checking</span> : "",
        <span key={check?.statement} class={check ? "position" : "position muted"} title={check?.open || check?.statement}>
          {check ? (check.open ? `Open: ${check.open}` : check.statement) : round ? "Checks once everyone has answered" : "Checks from Round 1 on"}
        </span>)}
    </ul>
  );
}

function Answers({ view, id, round, all, setAll, files }: { view: DebateView; id: string; round: number; all: boolean; setAll: (all: boolean) => void; files: string[] }) {
  const performer = view.find(id);
  const rounds = all ? view.rounds.filter((r) => view.spoke(id, r.round)) : view.rounds.filter((r) => r.round === round && view.spoke(id, round));
  const waiting = performer.startedAt !== undefined && (all || round >= (view.latest?.round ?? 0));
  return (
    <div class="reading">
      <div class="reading-head">
        <h2>{performer.name}{!all && <span class="muted">, {roundName(round)}</span>}</h2>
        <div class="switch" role="group" aria-label="How much to show">
          <button aria-pressed={!all} onClick={() => setAll(false)}><Icon name="one" size={14} />This round</button>
          <button aria-pressed={all} onClick={() => setAll(true)}><Icon name="all" size={14} />All rounds</button>
        </div>
      </div>
      {rounds.map((r) => (
        <section key={`${id} ${r.round}`} data-round={r.round}>
          {all && <h3 class="round">{roundName(r.round)}</h3>}
          {id === MODERATOR ? <CheckBody view={view} found={r} files={files} /> : <Answer message={r.messages.get(id)!} found={r} files={files} />}
          {r.comment && <div class="comment"><h4>Your thoughts after {r.round ? roundName(r.round) : "the opening"}</h4><p>{r.comment}</p></div>}
        </section>
      ))}
      {waiting ? <p class="muted waiting">{performer.lookup ? `Looking up ${performer.lookup}` : id === MODERATOR ? "Checking for agreement…" : "Thinking…"}</p>
        : !rounds.length && <p class="muted">{id === MODERATOR ? (round ? "No check of this round yet." : "The moderator checks for agreement from Round 1 on.") : performer.dropped ? "Left the debate before answering." : "No answer yet in this round."}</p>}
    </div>
  );
}

function Answer({ message, found, files }: { message: Message; found: Round; files: string[] }) {
  const verdict = found.check?.agents.find((a) => a.agentId === message.agentId);
  return (
    <>
      {message.previous && <p class="before"><span class="hidden">Before: </span>{message.previous}</p>}
      <p class="lead">{message.position}{message.revised && <small class="changed"><Icon name="changed" size={14} />changed position</small>}</p>
      <Prose text={message.text} files={files} />
      {message.lookups.length > 0 && (
        <details><summary><Icon name="web" size={14} />{message.lookups.length} {message.lookups.length === 1 ? "lookup" : "lookups"}</summary>
          <ul>{message.lookups.map((l) => <li key={l}>{/^https?:\/\//.test(l) ? <Link url={l} full /> : l}</li>)}</ul>
        </details>
      )}
      {verdict && <p class="verdict-note"><strong class={verdict.agrees ? "yes" : "no"}><Icon name={verdict.agrees ? "yes" : "no"} size={14} />{verdict.agrees ? "Aligned" : "Not aligned"}</strong> according to the moderator. {verdict.note}</p>}
    </>
  );
}

function CheckBody({ view, found, files }: { view: DebateView; found: Round; files: string[] }) {
  const check = found.check!;
  return (
    <>
      <h4>Possible shared answer</h4>
      <Prose text={check.statement} files={files} />
      <ul class="verdicts">
        {view.agents.map((agent, i) => {
          const verdict = check.agents.find((a) => a.agentId === agent.id);
          return verdict && (
            <li key={agent.id}>
              <Sprite kind={characterAt(i)} color={PLATES[i % PLATES.length]!} />
              <div><strong>{agent.name}</strong> <span class={verdict.agrees ? "yes" : "no"}><Verdict agrees={verdict.agrees} /></span><p>{verdict.note}</p></div>
            </li>
          );
        })}
      </ul>
      {check.open && <><h4>Still open</h4><p>{check.open}</p></>}
    </>
  );
}

function Result({ view, files }: { view: DebateView; files: string[] }) {
  const sections = parseReport(view.report);
  const { headline, detail } = splitAnswer(view.conclusion ?? "");
  // With an agreed answer on top, the report's own conclusion only repeats it.
  const repeated = view.conclusion && sections.length > 1 ? sections[0] : undefined;
  const rest = repeated ? sections.slice(1) : sections;
  const sources = sourcesIn(view.conclusion, view.report);
  const last = view.rounds.findLast((r) => r.tally);
  const agreed = view.outcome === "consensus";
  const tally = last && `${last.tally!.accepted} of ${last.tally!.total} aligned after ${roundName(last.round)}`;
  return (
    <div class="reading result">
      <header>
        <p class={agreed ? "outcome yes" : "outcome"}><Icon name={!view.outcome ? "busy" : agreed ? "yes" : "none"} size={18} />{view.outcome ? OUTCOMES[view.outcome] : "Writing the report"}{tally && <span class="muted">, {tally}</span>}</p>
        {headline && <h2 class={headline.length > 140 ? "headline long" : "headline"}>{headline}</h2>}
        {detail && <Prose text={detail} files={files} />}
        {repeated && <details><summary>Conclusion as written in the report</summary><Prose text={repeated.body} files={files} /></details>}
      </header>
      {rest.map((s) => <section key={s.heading}>{s.heading && <h3>{s.heading}</h3>}<Prose text={s.body} files={files} /></section>)}
      {sources.length > 0 && <section><h3>Sources</h3><ol class="sources">{sources.map((url) => <li key={url}><Link url={url} full /></li>)}</ol></section>}
    </div>
  );
}

const statusIcon = (view: DebateView): IconName =>
  view.broken ? "alert" : view.outcome ? (view.outcome === "consensus" ? "yes" : "none") : view.failure ? "warning" : view.waiting ? "one" : view.paused ? "pause" : "busy";

function Status({ view, live }: { view: DebateView; live: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (view.done) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [view, view.done]);
  const elapsed = view.startedAt ? clock((view.endedAt ?? Date.now()) - view.startedAt) : "0:00";
  return (
    <>
      <p role="status"><Icon name={statusIcon(view)} /><strong>{activity(view)}</strong> <span class="muted">{view.calls} {view.calls === 1 ? "call" : "calls"}, {elapsed}</span></p>
      {live && !view.done ? (
        <div class="actions">
          <button title="Stop without a report" onClick={() => void api.control("stop")}><Icon name="stop" />Stop now</button>
          {!view.failure && <>
            {!view.waiting && <button onClick={() => void api.control(view.paused ? "resume" : "pause")}><Icon name={view.paused ? "play" : "pause"} />{view.paused ? "Resume" : "Pause"}</button>}
            <button class={view.waiting ? undefined : "primary"} disabled={view.phase.phase === "report"} onClick={() => void api.control("finish")}><Icon name="finish" />End and summarize</button>
          </>}
        </div>
      ) : view.id && <button onClick={() => void api.reveal(view.id!)}><Icon name="folder" />Show transcript in Finder</button>}
    </>
  );
}

/** Holds the debate between rounds. It never takes the focus, so the arrow keys keep working for reading. */
function CommentBar({ view }: { view: DebateView }) {
  const [text, setText] = useState(view.draft);
  const send = () => text.trim() && void api.comment(text);
  return (
    <form class="comment-bar" onSubmit={(e) => (e.preventDefault(), send())}>
      <textarea rows={2} aria-label="Your thoughts" placeholder="What do you think of their answers? Every agent reads this before the next round." value={text}
        onInput={(e) => setText((view.draft = e.currentTarget.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) (e.preventDefault(), send());
        }} />
      <div class="actions">
        <button type="button" onClick={() => void api.comment("")}>Continue without comment</button>
        <button class="primary" disabled={!text.trim()}><Icon name="send" />Send and continue</button>
      </div>
    </form>
  );
}

function FailureBar({ view }: { view: DebateView }) {
  const { agentId, error, canDrop } = view.failure!;
  const name = view.find(agentId).name;
  const choose = (choice: FailureChoice) => () => void api.resolveFailure(choice);
  return (
    <div class="failure" role="alert">
      <p><Icon name="warning" /><strong>{name} could not answer.</strong> {error}</p>
      <div class="actions">
        <button onClick={choose("end")}><Icon name="finish" />End and summarize</button>
        {canDrop && <button onClick={choose("drop")}><Icon name="drop" />Continue without {name}</button>}
        <button class="primary" onClick={choose("retry")}><Icon name="retry" />Try again</button>
      </div>
    </div>
  );
}
