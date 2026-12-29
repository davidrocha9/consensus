import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AskRequest, Connection, Model, Provider } from "../types.ts";
import { emptyDir, run, start, TURN_TIMEOUT, withTimeout } from "./process.ts";

// Gemini plans are served by Google's Antigravity CLI. Its terms allow running the unmodified CLI headless.
const CLI = "agy";
const AGENT = "consensus";
const SEARCH = "search_web";

// These replace the user's own settings for the turn. Anything not denied here asks first, which headless runs refuse.
const SETTINGS = JSON.stringify({
  agentMode: "", toolPermission: "request-review", useG1Credits: false,
  permissions: { allow: [], ask: [], deny: ["command(*)", "read_file(*)", "write_file(*)", "mcp(*)"] },
});
const LOCKDOWN = ["--no-server", "--sandbox", "--disable-slash-commands", "--settings", SETTINGS,
  "--input-format", "stream-json", "--output-format", "stream-json"];

/** An agent with our prompt in place of the built-in one, and no tools beyond those listed. */
export const agentFile = (system: string, web: boolean) => `---
name: ${AGENT}
description: One participant in a debate
excludeDefaultComponents: true
subagent: false
tools: [${web ? SEARCH : ""}]
---
${system}
`;

/** The CLI lists every model once per reasoning level: "gemini-4-neon-high  Gemini Neon (High)". */
export function parseModels(raw: string): Model[] {
  const models = new Map<string, Model>();
  for (const line of raw.split("\n")) {
    const [, slug, label] = /^\s*(gemini-\S+)\s+(\S.*?)\s*$/.exec(line) ?? [];
    if (!slug || !label || slug.includes("orchestrator")) continue; // orchestrators run teams of agents
    const [, base, effort] = /^(.+)-(low|medium|high|xhigh|max)$/.exec(slug) ?? [, slug, undefined];
    const model = models.get(base!) ?? { provider: "gemini" as const, id: base!, name: label.replace(/\s*\([^)]*\)$/, ""), description: "", efforts: [] };
    if (effort) model.efforts.unshift({ id: effort }); // listed from most to least
    models.set(base!, model);
  }
  return [...models.values()];
}

/** With this setting the CLI bills a Gemini API key instead of using the plan. */
function usesApiKey(): boolean {
  try {
    return JSON.parse(readFileSync(join(homedir(), ".gemini", "antigravity-cli", "settings.json"), "utf8")).modelProvider === "gemini";
  } catch {
    return false; // no settings yet
  }
}

export class GeminiProvider implements Provider {
  id = "gemini" as const;

  async connect(): Promise<Connection> {
    const base = { provider: this.id, label: "Gemini", models: [] };
    const status = await run(CLI, ["login", "--status"]);
    if (status.missing) return { ...base, state: "missing", detail: "Antigravity CLI is not installed" };
    const metered = usesApiKey();
    if (!status.ok && !metered) return { ...base, state: "signed-out", detail: "not signed in" };
    const list = await run(CLI, ["models"]);
    const models = parseModels(list.stdout);
    if (!models.length) return { ...base, state: "error", detail: list.stderr.trim().slice(-300) || "Could not list Gemini models" };
    return { ...base, state: "ready", detail: metered ? "API key (billed per token)" : "Google account", metered, models };
  }

  async ask({ model, effort, system, prompt, schema, signal, onDelta, web, onLookup }: AskRequest): Promise<string> {
    signal.throwIfAborted();
    // Agents run side by side with different prompts, so each turn gets a folder of its own.
    const cwd = mkdtempSync(join(emptyDir(), "gemini-"));
    mkdirSync(join(cwd, ".agents", "agents"), { recursive: true });
    writeFileSync(join(cwd, ".agents", "agents", `${AGENT}.md`), agentFile(system, Boolean(web)));
    const args = [...LOCKDOWN, "--agent", AGENT, "--model", effort ? `${model}-${effort}` : model];
    if (schema) args.push("--json-schema", JSON.stringify(schema));
    let result: any;
    let forbidden: string | undefined;
    const cli = start(CLI, args, (m) => {
      if (m.event === "result") result = m.result;
      const step = m.event === "step_update" ? m.step_update : undefined;
      if (step?.step_type === "tool") {
        const tool = step.tool_name ?? step.tool_info?.name;
        // Backstop: lockdown should make this impossible, so seeing it means it failed.
        if (!web || tool !== SEARCH) {
          forbidden = tool ?? "unknown";
          cli.child.kill();
        } else if (step.tool_info?.parameters?.query) onLookup?.(step.tool_info.parameters.query);
      } else if (step?.step_type === "agent_response" && step.text_delta) onDelta?.(step.text_delta);
    }, cwd);
    const abort = () => cli.child.kill();
    signal.addEventListener("abort", abort, { once: true });
    try {
      cli.child.stdin.end(JSON.stringify({ event: "user", message: { content: prompt } }) + "\n");
      const { code, stderr } = await withTimeout(cli.exited, TURN_TIMEOUT, "Gemini turn");
      signal.throwIfAborted();
      if (forbidden) throw new Error(`Gemini tried to use a tool (${forbidden}); turn aborted`);
      if (result?.status !== "SUCCESS") throw new Error(result?.error || stderr || `${CLI} exited with code ${code}`);
      const text = schema && result.structured_output ? JSON.stringify(result.structured_output) : result.response;
      if (!text?.trim()) throw new Error("Gemini returned an empty answer");
      return text;
    } finally {
      signal.removeEventListener("abort", abort);
      cli.child.kill();
      rmSync(cwd, { recursive: true, force: true });
    }
  }

  close() {}
}
