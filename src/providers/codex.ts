import type { AskRequest, Connection, Model, Provider } from "../types.ts";
import { emptyDir, run, start, TURN_TIMEOUT, withTimeout } from "./process.ts";

const DISABLED_FEATURES = ["shell_tool", "unified_exec", "code_mode_host", "apps", "plugins", "multi_agent",
  "multi_agent_v2", "goals", "image_generation", "browser_use", "computer_use", "in_app_browser", "view_image"];
const LOCKDOWN = ["agents.enabled=false", "project_doc_max_bytes=0",
  ...DISABLED_FEATURES.map((f) => `features.${f}=false`)].flatMap((c) => ["-c", c]);

// Backstop: lockdown should make these impossible, so seeing one means it failed.
const TOOL_ITEMS = new Set(["commandExecution", "fileChange", "mcpToolCall", "dynamicToolCall", "imageView"]);
// Codex reaches web search through its code runner, which has no file, process or network access of its own.
// The runner can only be switched per process, so web and offline turns use separate ones. Later -c flags win.
const NO_WEB = ["-c", 'web_search="disabled"'];
const WEB_ONLY = ["-c", 'web_search="live"', "-c", "features.code_mode_host=true"];

/** The searches or pages behind one web item. A single item can open several pages. */
export function lookups({ action, query, results }: any): string[] {
  const searches = [action?.query, ...(action?.queries ?? [])].filter(Boolean);
  // For opened pages the action names only the first, while the results include them all.
  const pages = [action?.url, ...(results ?? []).map((r: any) => r.url)].filter(Boolean);
  return [...new Set<string>(searches.length ? searches : pages.length ? pages : [query].filter(Boolean))];
}

export function parseModels(raw: any[]): Model[] {
  return raw
    .filter((m) => !m.hidden)
    .map((m) => ({
      provider: "codex" as const,
      id: m.model,
      name: m.displayName,
      description: m.description + (m.isDefault ? " (default)" : ""),
      efforts: m.supportedReasoningEfforts.map((e: any) => ({ id: e.reasoningEffort, description: e.description })),
      defaultEffort: m.defaultReasoningEffort,
    }));
}

/** User-configured MCP servers can run code, so each one is switched off by name. */
async function disableMcpServers(): Promise<string[]> {
  const list = await run("codex", ["mcp", "list", "--json", ...LOCKDOWN]);
  if (!list.ok) throw new Error(`Could not list Codex MCP servers: ${list.stderr.trim()}`);
  return (JSON.parse(list.stdout) as { name: string }[]).flatMap(({ name }) => {
    if (!/^[\w-]+$/.test(name)) throw new Error(`Cannot safely disable the Codex MCP server "${name}"`);
    return ["-c", `mcp_servers.${name}.enabled=false`];
  });
}

/** An app-server process shared by Codex agents; each turn gets its own ephemeral thread. */
class AppServer {
  private dead?: Error;
  private cli: ReturnType<typeof start>;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private threads = new Map<string, (message: any) => void>();

  constructor(args: string[], onExit: () => void) {
    this.cli = start("codex", ["app-server", ...LOCKDOWN, ...args], (m) => this.receive(m));
    this.cli.exited.finally(onExit).catch(() => {});
    this.cli.exited.then(({ stderr }) => this.fail(new Error(`Codex stopped: ${stderr.slice(-500)}`)), (e) => this.fail(e));
  }

  private receive(m: any) {
    if (m.method && m.id !== undefined) {
      this.cli.send({ id: m.id, error: { code: -32601, message: "Consensus agents cannot use tools" } });
    } else if (m.method) {
      this.threads.get(m.params?.threadId)?.(m);
    } else {
      const call = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) call?.reject(new Error(m.error.message));
      else call?.resolve(m.result);
    }
  }

  private fail(error: Error) {
    this.dead = error;
    for (const call of this.pending.values()) call.reject(error);
    for (const listener of this.threads.values()) listener({ method: "dead", error });
    this.pending.clear();
  }

  request(method: string, params: object): Promise<any> {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.nextId++;
    const reply = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.cli.send({ id, method, params });
    return withTimeout(reply, 60_000, `Codex ${method}`).finally(() => this.pending.delete(id));
  }

  async initialize() {
    await this.request("initialize", { clientInfo: { name: "consensus", title: "Consensus", version: "0.1.0" } });
    this.cli.send({ method: "initialized" });
  }

  listen(threadId: string, listener: (message: any) => void) {
    this.threads.set(threadId, listener);
    return () => void this.threads.delete(threadId);
  }

  close() {
    this.cli.child.kill();
  }
}

export class CodexProvider implements Provider {
  id = "codex" as const;
  private servers = new Map<boolean, Promise<AppServer>>();

  private getServer(web: boolean): Promise<AppServer> {
    const running = this.servers.get(web);
    if (running) return running;
    const starting = (async () => {
      const server = new AppServer([...(web ? WEB_ONLY : NO_WEB), ...(await disableMcpServers())], () => this.servers.delete(web));
      await server.initialize();
      return server;
    })();
    this.servers.set(web, starting);
    starting.catch(() => this.servers.delete(web)); // so a retry starts afresh
    return starting;
  }

  async connect(): Promise<Connection> {
    const base = { provider: this.id, label: "Codex", models: [] };
    if ((await run("codex", ["--version"])).missing) return { ...base, state: "missing", detail: "Codex CLI is not installed" };
    try {
      const server = await this.getServer(false);
      const { account } = await server.request("account/read", {});
      if (!account) return { ...base, state: "signed-out", detail: "not signed in" };
      const raw: any[] = [];
      let cursor: string | null = null;
      do {
        const page: any = await server.request("model/list", { cursor });
        raw.push(...page.data);
        cursor = page.nextCursor ?? null;
      } while (cursor);
      const metered = account.type !== "chatgpt";
      return {
        ...base,
        state: "ready",
        detail: metered ? `${account.type} (billed per token)` : `ChatGPT ${account.planType} plan`,
        metered,
        models: parseModels(raw),
      };
    } catch (e) {
      return { ...base, state: "error", detail: (e as Error).message };
    }
  }

  async ask({ model, effort, system, prompt, schema, signal, onDelta, web, onLookup }: AskRequest): Promise<string> {
    signal.throwIfAborted();
    const server = await this.getServer(Boolean(web));
    const { thread } = await server.request("thread/start", {
      model, cwd: emptyDir(), ephemeral: true, sandbox: "read-only", approvalPolicy: "never", baseInstructions: system,
    });
    let turnId: string | undefined;
    let text = "";
    const commentary = new Set<string>();
    const interrupt = () => {
      if (turnId) server.request("turn/interrupt", { threadId: thread.id, turnId }).catch(() => {});
    };
    let abort = () => {};
    let unlisten = () => {};
    const done = new Promise<void>((resolve, reject) => {
      abort = () => (interrupt(), reject(signal.reason));
      unlisten = server.listen(thread.id, ({ method, params, error }) => {
        if (method === "dead") return reject(error);
        const item = params.item;
        if (method === "item/started" && (TOOL_ITEMS.has(item.type) || (item.type === "webSearch" && !web))) {
          interrupt();
          reject(new Error(`Codex tried to use a tool (${item.type}); turn aborted`));
        } else if (method === "item/started" && item.phase === "commentary") {
          commentary.add(item.id);
        } else if (method === "item/agentMessage/delta" && !commentary.has(params.itemId)) {
          onDelta?.(params.delta);
        } else if (method === "item/completed" && item.type === "webSearch") {
          for (const what of lookups(item)) onLookup?.(what);
        } else if (method === "item/completed" && item.type === "agentMessage" && item.phase !== "commentary") {
          text = item.text;
        } else if (method === "turn/completed") {
          if (params.turn.status === "completed") resolve();
          else reject(new Error(params.turn.error?.message ?? `Codex turn ${params.turn.status}`));
        }
      });
    });
    done.catch(() => {}); // may reject while turn/start is still in flight
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      const { turn } = await server.request("turn/start", {
        threadId: thread.id, effort, outputSchema: schema, input: [{ type: "text", text: prompt, text_elements: [] }],
      });
      turnId = turn.id;
      if (signal.aborted) interrupt();
      await withTimeout(done, TURN_TIMEOUT, "Codex turn").catch((e) => (interrupt(), Promise.reject(e)));
      if (!text.trim()) throw new Error("Codex returned an empty answer");
      return text;
    } finally {
      unlisten();
      signal.removeEventListener("abort", abort);
    }
  }

  close() {
    for (const server of this.servers.values()) server.then((s) => s.close(), () => {});
  }
}
