import type { AskRequest, Connection, Model, Provider } from "../types.ts";
import { run, start, TURN_TIMEOUT, withTimeout } from "./process.ts";

// No MCP servers, no user customizations, nothing saved to session history.
const ISOLATED = ["-p", "--safe-mode", "--strict-mcp-config", "--no-session-persistence",
  "--output-format", "stream-json", "--verbose"];
const NO_TOOLS = ["--tools", ""];
// Page reading is kept off this machine, so a hostile page cannot point an agent at local services.
const WEB_ONLY = ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch", "--settings",
  JSON.stringify({ permissions: { deny: ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].map((h) => `WebFetch(domain:${h})`) } })];

export function parseModels(raw: any[]): Model[] {
  const fallback = raw.find((m) => m.value === "default")?.resolvedModel;
  return raw
    .filter((m) => m.value !== "default")
    .map((m) => ({
      provider: "claude" as const,
      id: m.resolvedModel ?? m.value,
      name: m.displayName,
      description: m.description + (m.resolvedModel === fallback ? " (default)" : ""),
      efforts: (m.supportedEffortLevels ?? []).map((id: string) => ({ id })),
    }));
}

async function listModels(): Promise<Model[]> {
  let cli: ReturnType<typeof start>;
  const reply = new Promise<any>((resolve, reject) => {
    cli = start("claude", [...ISOLATED, ...NO_TOOLS, "--input-format", "stream-json"], (m) => {
      if (m.type === "control_response") resolve(m.response);
    });
    cli.exited.then(({ stderr }) => reject(new Error(stderr || "claude exited early")), reject);
    cli.send({ type: "control_request", request_id: "models", request: { subtype: "initialize" } });
  });
  try {
    const response = await withTimeout(reply, 30_000, "Listing Claude models");
    if (response.subtype !== "success") throw new Error(response.error ?? "Could not list Claude models");
    return parseModels(response.response.models ?? []);
  } finally {
    cli!.child.kill();
  }
}

export class ClaudeProvider implements Provider {
  id = "claude" as const;

  async connect(): Promise<Connection> {
    const base = { provider: this.id, label: "Claude", models: [] };
    const status = await run("claude", ["auth", "status"]);
    if (status.missing) return { ...base, state: "missing", detail: "Claude Code is not installed" };
    try {
      const auth = JSON.parse(status.stdout);
      if (!auth.loggedIn) return { ...base, state: "signed-out", detail: "not signed in" };
      const metered = auth.authMethod !== "claude.ai";
      return {
        ...base,
        state: "ready",
        detail: metered ? `${auth.authMethod} (billed per token)` : `${auth.subscriptionType} plan`,
        metered,
        models: await listModels(),
      };
    } catch (e) {
      return { ...base, state: "error", detail: status.stderr.trim() || (e as Error).message };
    }
  }

  async ask({ model, effort, system, prompt, schema, signal, onDelta, web, onLookup }: AskRequest): Promise<string> {
    signal.throwIfAborted();
    const args = [...ISOLATED, ...(web ? WEB_ONLY : NO_TOOLS), "--include-partial-messages", "--model", model, "--system-prompt", system];
    if (effort) args.push("--effort", effort);
    if (schema) args.push("--json-schema", JSON.stringify(schema));
    let result: any;
    const cli = start("claude", args, (m) => {
      if (m.type === "result") result = m;
      if (m.type === "assistant") {
        for (const block of m.message.content) {
          if (block.type === "tool_use" && block.name.startsWith("Web")) onLookup?.(block.input.query ?? block.input.url);
        }
      }
      const delta = m.type === "stream_event" && m.event.type === "content_block_delta" ? m.event.delta : undefined;
      if (delta?.type === "text_delta") onDelta?.(delta.text);
    });
    const abort = () => cli.child.kill();
    signal.addEventListener("abort", abort, { once: true });
    try {
      cli.child.stdin.end(prompt);
      const { code, stderr } = await withTimeout(cli.exited, TURN_TIMEOUT, "Claude turn");
      signal.throwIfAborted();
      if (!result || result.is_error || result.subtype !== "success") {
        throw new Error(result?.result || result?.errors?.join("; ") || stderr || `claude exited with code ${code}`);
      }
      return schema && result.structured_output ? JSON.stringify(result.structured_output) : result.result;
    } finally {
      signal.removeEventListener("abort", abort);
      cli.child.kill();
    }
  }

  close() {}
}
