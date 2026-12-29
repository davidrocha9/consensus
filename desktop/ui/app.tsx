import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Connection } from "../../src/types.ts";
import type { Past } from "../api.ts";
import { api, reason } from "./bridge.ts";
import { Icon } from "./icon.tsx";
import { DebatePage } from "./debate.tsx";
import { Sidebar } from "./sidebar.tsx";
import { initialSetup, SetupPage, type Draft } from "./setup.tsx";
import { DebateView } from "./view.ts";

type Page = { at: "setup" } | { at: "live" } | { at: "past"; view: DebateView };

function App() {
  const [page, setPage] = useState<Page>({ at: "setup" });
  const [draft, setDraft] = useState<Draft>({ topic: "", files: [], errors: [] });
  const [connections, setConnections] = useState<Connection[]>();
  const [connectError, setConnectError] = useState<string>();
  const [past, setPast] = useState<Past[]>([]);
  const [problem, setProblem] = useState("");
  const [dropping, setDropping] = useState(false);
  const [wide, setWide] = useState(localStorage.getItem("sidebar") !== "hidden");
  const toggle = () => setWide((shown) => (localStorage.setItem("sidebar", shown ? "hidden" : "shown"), !shown));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === "b") toggle();
      else if (!wide && (e.key === "f" || e.key === "k")) {
        toggle();
        setTimeout(() => document.querySelector<HTMLInputElement>(".search input")?.focus(), 50); // once it is on the page
      }
            else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [wide]);
  const live = useRef<DebateView>(undefined);
  const [, redraw] = useState(0);
  const update = (patch: Partial<Draft>) => setDraft((old) => ({ ...old, ...patch }));
  const refresh = () => void api.history().then(setPast, (e) => setProblem(reason(e)));

  const connect = async () => {
    setConnectError(undefined);
    try {
      const { connections, saved } = await api.connect();
      setConnections(connections);
      const models = connections.flatMap((c) => c.models);
      // After a sign-in, keep the lineup being edited as long as its models still exist.
      setDraft((old) => {
        const intact = old.setup?.agents.every((a) => models.some((m) => m.provider === a.provider && m.id === a.model));
        return { ...old, setup: intact ? old.setup : initialSetup(saved, models) };
      });
    } catch (e) {
      setConnectError(reason(e));
    }
  };

  useEffect(() => {
    api.onUpdate((message) => {
      if (message.kind === "started") {
        live.current = new DebateView(message.config, message.id);
        if (message.id) setDraft((old) => ({ ...old, topic: "", files: [], errors: [] })); // the demo leaves the draft alone
        setPage({ at: "live" });
        refresh();
      } else if (message.kind === "event") live.current?.apply(message.event, message.at);
      else if (message.kind === "show") setPage({ at: "live" });
      else {
        live.current?.finish(Date.now(), message.error);
        refresh();
      }
      redraw((n) => n + 1);
    });
    void connect();
    refresh();
  }, []);

  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(false);
      setPage({ at: "setup" });
      api.addDropped([...e.dataTransfer!.files]).then(update, (error) => update({ errors: [reason(error)] }));
    };
    addEventListener("dragover", over);
    addEventListener("dragleave", leave);
    addEventListener("drop", drop);
    return () => (removeEventListener("dragover", over), removeEventListener("dragleave", leave), removeEventListener("drop", drop));
  }, []);

  const running = Boolean(live.current && !live.current.done);
  const open = async (id: string) => {
    setProblem("");
    if (live.current?.id === id) return setPage({ at: "live" });
    try {
      const { config, events } = await api.open(id);
      setPage({ at: "past", view: DebateView.replay(config, events, id) });
    } catch (e) {
      setProblem(reason(e));
    }
  };
  const shown = page.at === "past" ? page.view : page.at === "live" ? live.current : undefined;

  return (
    <>
      <Sidebar hidden={!wide} collapse={toggle} past={past} shownId={shown?.id} runningId={running ? live.current!.id : undefined} refresh={refresh}
        open={(id) => void open(id)} removed={(id) => shown?.id === id && setPage({ at: "setup" })}
        newDebate={() => setPage({ at: "setup" })} onNew={page.at === "setup"}
        demo={running ? undefined : () => void api.demo().catch((e) => setProblem(reason(e)))}
        runningDemo={running && !live.current!.id ? () => setPage({ at: "live" }) : undefined} onDemo={page.at === "live"}
        problem={problem} setProblem={setProblem} />
      <main class={wide ? undefined : "alone"}>
        <div class="drag" />
        {!wide && (
          <div class="topbar">
            <button class="toggle" aria-label="Show sidebar" title="Show sidebar (⌘B)" onClick={toggle}><Icon name="sidebar" size={18} /></button>
            <button class="toggle" aria-label="New debate" title="New debate (⌘N)" onClick={() => setPage({ at: "setup" })}><Icon name="compose" size={18} /></button>
          </div>
        )}
        {shown ? <DebatePage key={shown.id ?? `demo-${shown.startedAt}`} view={shown} live={shown === live.current} title={past.find((d) => d.id === shown.id)?.title} />
          : <SetupPage draft={draft} update={update} connections={connections} connectError={connectError} reconnect={connect} busy={running} />}
      </main>
      {dropping && <div class="drop"><Icon name="attach" size={40} />Drop to give these files to every agent</div>}
    </>
  );
}

render(<App />, document.getElementById("app")!);
