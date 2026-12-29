import { spawn } from "node:child_process";
import { basename, join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from "electron";
import { DEMO, demoProviders } from "../src/demo.ts";
import { Debate, type DebateOptions } from "../src/engine.ts";
import { addContextFile, readContextFile } from "../src/files.ts";
import { detectLanguage } from "../src/language.ts";
import { loadSetup, restoreSetup, saveSetup, type Setup } from "../src/last-setup.ts";
import { LOGIN, nameAgents } from "../src/options.ts";
import { ClaudeProvider } from "../src/providers/claude.ts";
import { CodexProvider } from "../src/providers/codex.ts";
import { cleanup } from "../src/providers/process.ts";
import { Store } from "../src/store.ts";
import type { ContextFile, DebateConfig, FailureChoice, Model } from "../src/types.ts";
import type { Api, Files, PastAction, Update } from "./api.ts";
import { debateDir, labelPast, listPast, openPast, searchPast } from "./history.ts";
import { useShellPath } from "./path.ts";

let win: BrowserWindow | undefined;
let providers = { claude: new ClaudeProvider(), codex: new CodexProvider() };
let models: Model[] = [];
let files: ContextFile[] = [];
let running: Debate | undefined;
let runningId: string | undefined;
let answerFailure: ((choice: FailureChoice) => void) | undefined;
const pathReady = useShellPath();

const send = (update: Update) => {
  if (win && !win.isDestroyed()) win.webContents.send("update", update);
};
const info = (list: ContextFile[]) => list.map(({ name, text }) => ({ name, characters: text.length }));

let adding: Promise<unknown> = Promise.resolve();
/** One batch at a time, so two quick drops cannot overwrite each other. */
function addPaths(paths: string[]): Promise<Files> {
  const result = adding.then(async () => {
    const errors: string[] = [];
    for (const path of paths) {
      try {
        files = addContextFile(files, await readContextFile(path));
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    return { files: info(files), errors };
  });
  adding = result.catch(() => {});
  return result;
}

function launch(config: DebateConfig, using: DebateOptions["providers"], store?: Store) {
  if (running) throw new Error("A debate is already running");
  const debate = new Debate({
    config, providers: using,
    emit: (event) => {
      store?.handle(event);
      send({ kind: "event", at: Date.now(), event });
    },
    onFailure: () => new Promise((resolve) => (answerFailure = resolve)),
  });
  running = debate;
  runningId = store && basename(store.dir);
  send({ kind: "started", id: runningId, config: { ...config, files: info(config.files ?? []) } });
  const done = (error?: string) => {
    running = runningId = answerFailure = undefined;
    send({ kind: "finished", error });
  };
  debate.run().then(() => done(), (e: Error) => done(e.message));
}

const api: Api = {
  async connect() {
    await pathReady;
    if (!running) {
      // Fresh processes, so a sign-in made since the last look is noticed.
      providers.codex.close();
      providers = { claude: new ClaudeProvider(), codex: new CodexProvider() };
    }
    const connections = await Promise.all([providers.claude.connect(), providers.codex.connect()]);
    models = connections.flatMap((c) => c.models);
    return { connections, saved: restoreSetup(loadSetup(), models) };
  },
  async signIn(provider) {
    if (!Object.hasOwn(LOGIN, provider)) throw new Error("Unknown provider");
    await pathReady;
    // The official CLI opens the browser and keeps the login; this app never sees it.
    const child = spawn(provider, LOGIN[provider].args, { stdio: "ignore", timeout: 5 * 60_000 });
    await new Promise<void>((resolve, reject) => child.once("error", reject).once("close", () => resolve()));
  },
  async chooseFiles() {
    const { filePaths } = await dialog.showOpenDialog(win!, {
      message: "Choose files for the agents to read", buttonLabel: "Add", properties: ["openFile", "multiSelections"],
    });
    return addPaths(filePaths);
  },
  addPaths,
  async removeFile(name) {
    files = files.filter((f) => f.name !== name);
    return { files: info(files), errors: [] };
  },
  async start(topic, setup) {
    await adding;
    if (running) throw new Error("A debate is already running");
    const valid = restoreSetup(setup, models);
    if (!topic.trim()) throw new Error("Type a topic first");
    if (valid.agents?.length !== setup.agents.length) throw new Error("Some of these models are no longer available. Choose the agents again.");
    const agents = nameAgents(valid.agents, models);
    const config: DebateConfig = {
      topic: topic.trim(), files: files.length ? files : undefined, agents,
      language: valid.language ?? detectLanguage(topic), maxRounds: valid.maxRounds ?? 0, rule: valid.rule ?? "unanimous",
      web: setup.web === true, moderatorId: agents[valid.moderator ?? 0]!.id,
    };
    saveSetup({ ...setup, agents: valid.agents } satisfies Setup);
    launch(config, providers, new Store(config));
    files = []; // the next debate starts clean, so private files are never reused by accident
  },
  async demo() {
    launch(DEMO, demoProviders());
  },
  async control(action) {
    if (action === "pause" || action === "resume") running?.setPaused(action === "pause");
    else if (action === "finish") running?.finish();
    else if (action === "stop") running?.stop();
  },
  async resolveFailure(choice) {
    answerFailure?.(choice);
    answerFailure = undefined;
  },
  history: () => listPast(),
  open: (id) => openPast(id),
  search: (query) => searchPast(query),
  label: (id, change) => labelPast(id, change),
  menu: ({ pinned, archived }, busy) => new Promise((resolve) => {
    const item = (label: string, action: PastAction, enabled = true) => ({ label, enabled, click: () => resolve(action) });
    Menu.buildFromTemplate([
      item("Rename", "rename"),
      item(pinned ? "Unpin" : "Pin", "pin"),
      item(archived ? "Unarchive" : "Archive", "archive", !busy),
      { type: "separator" },
      item("Show Transcript in Finder", "reveal"),
      { type: "separator" },
      item("Delete…", "delete", !busy),
    // The menu can report closing just before the click arrives.
    ]).popup({ window: win, callback: () => setTimeout(() => resolve(undefined), 200) });
  }),
  async remove(id) {
    const dir = debateDir(id);
    if (id === runningId) throw new Error("Stop this debate before deleting it");
    const past = (await listPast()).find((p) => p.id === id);
    const { response } = await dialog.showMessageBox(win!, {
      type: "warning", message: `Delete “${past?.title ?? past?.topic ?? id}”?`, detail: "It moves to the Trash, so you can still restore it from there.",
      buttons: ["Delete", "Cancel"], defaultId: 0, cancelId: 1,
    });
    if (response !== 0) return false;
    await shell.trashItem(dir);
    return true;
  },
  async reveal(id) {
    shell.showItemInFolder(join(debateDir(id), "transcript.md"));
  },
  async openLink(url) {
    // Links come from model output, so only ordinary web pages may open.
    if (["https:", "http:"].includes(new URL(url).protocol)) await shell.openExternal(url);
  },
};

for (const [method, handler] of Object.entries(api)) {
  ipcMain.handle(method, (event, ...args) => {
    if (event.sender !== win?.webContents) throw new Error("Unexpected sender");
    return (handler as (...args: unknown[]) => unknown)(...args);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 860, minWidth: 900, minHeight: 620, show: false, title: "Consensus",
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 17 }, backgroundColor: nativeTheme.shouldUseDarkColors ? "#17131f" : "#f5f4f8",
    webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.once("ready-to-show", () => win?.show());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_, __, allow) => allow(false));
  win.on("close", (event) => {
    if (!running) return;
    const choice = dialog.showMessageBoxSync(win!, {
      type: "warning", message: "Stop the debate and quit?", detail: "The rounds so far are saved, but there will be no final report.",
      buttons: ["Keep debating", "Stop and quit"], defaultId: 0, cancelId: 0,
    });
    if (choice === 0) event.preventDefault();
    else running.stop();
  });
  void win.loadFile(join(import.meta.dirname, "index.html"));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => (win?.restore(), win?.focus()));
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", cleanup);
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }]));
    createWindow();
  });
}
