import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./last-setup.ts";
import { MODERATOR, type DebateConfig, type DebateEvent } from "./types.ts";

export const DEBATES_DIR = join(DATA_DIR, "debates");

/** Saves each debate as an append-only event log plus a readable Markdown transcript. */
export class Store {
  readonly dir: string;
  private config: DebateConfig;
  private markdown: string[];

  constructor(config: DebateConfig, root = DEBATES_DIR) {
    this.config = config;
    const slug = config.topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "");
    this.dir = join(root, `${new Date().toISOString().slice(0, 19).replace(/:/g, "")}-${slug || "debate"}`);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.dir, "config.json"), JSON.stringify({
      ...config, files: config.files?.map(({ name, text }) => ({ name, characters: text.length })), // the text is not copied here
    }, null, 2));
    this.markdown = [
      `# ${config.topic}`,
      config.agents.map((a) => `- **${a.name}**: ${a.model}${a.effort ? `, ${a.effort} reasoning` : ""}${a.persona ? `. ${a.persona}` : ""}`).join("\n"),
      ...(config.files?.length ? [`Files: ${config.files.map((f) => f.name).join(", ")}`] : []),
    ];
  }

  handle = (event: DebateEvent) => {
    if (event.type === "delta") return;
    appendFileSync(join(this.dir, "events.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
    const block = this.toMarkdown(event);
    if (!block) return;
    this.markdown.push(block);
    writeFileSync(join(this.dir, "transcript.md"), this.markdown.join("\n\n") + "\n");
  };

  private toMarkdown(event: DebateEvent): string | undefined {
    const name = "agentId" in event ? (this.config.agents.find((a) => a.id === event.agentId)?.name ?? MODERATOR) : "";
    switch (event.type) {
      case "phase":
        if (event.phase === "opening") return "## Opening views";
        return event.phase === "discussion" ? `## Round ${event.round}` : undefined;
      case "message": return `### ${name}\n\n${event.text}\n\n> ${event.revised ? "Revised position" : "Position"}: ${event.position}${event.lookups.length ? `\n\nLooked up:\n${event.lookups.map((l) => `- ${l}`).join("\n")}` : ""}`;
      case "check": {
        const agents = event.check.agents.map((a) =>
          `- **${this.config.agents.find((x) => x.id === a.agentId)?.name}** (${a.agrees ? "aligned" : "not aligned"}): ${a.note}`);
        return [`### Moderator check`, event.check.statement, agents.join("\n"), ...(event.check.open ? [`Still open: ${event.check.open}`] : [])].join("\n\n");
      }
      case "tally": return `**${event.accepted} of ${event.total} aligned.**`;
      case "comment": return `### You\n\n${event.text}`;
      case "dropped": return `*${name} left the debate.*`;
      case "report": return `## Report\n\n${event.text}`;
      case "end": return `**Outcome: ${event.outcome.replaceAll("-", " ")}**${event.conclusion ? `\n\n${event.conclusion}` : ""}`;
    }
  }
}
