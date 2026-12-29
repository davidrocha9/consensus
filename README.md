<h1 align="center">Consensus</h1>

<p align="center"><strong>Give Claude, Codex and Gemini a question. Watch them debate until they agree.</strong></p>

<p align="center">
  <a href="docs/demo.mp4"><img src="docs/demo.webp" width="880" alt="Promo: four animal characters debate whether a hot dog is a sandwich, change their minds over two rounds and reach a shared answer"></a>
</p>

<p align="center"><a href="docs/demo.mp4">Watch in full quality</a> (39 seconds, no sound). It shows the desktop app playing a scripted debate.</p>

One model gives you one opinion. Consensus puts two to six agents around a table, has them answer separately, then lets them read and challenge each other. A moderator tracks who agrees, and you get the shared answer along with what changed minds.

- **Mix your panel.** Choose the model, reasoning level and persona for each agent.
- **Follow every position.** See who changed their mind, when, and why.
- **Bring your own material.** Add PDFs, Word documents, notes or code for every agent to read.
- **Let them look things up.** Agents can search the web and cite sources, or you can turn that off.
- **Use the plans you have.** It runs the Claude Code, Codex and Antigravity (Gemini) CLIs already on your computer and never reads your login tokens.
- **Pick your view.** Use the desktop app, or the same show in your terminal.

## Quick start

You need [Bun](https://bun.sh) 1.2.20 or newer.

```sh
git clone https://github.com/davidrocha9/consensus.git
cd consensus
bun install
bun start demo       # scripted preview in the terminal, no sign-in or plan usage
bun run desktop      # build and open the desktop app
```

For real debates, install and sign in to at least one of [Claude Code](https://code.claude.com/docs), [Codex CLI](https://developers.openai.com/codex) and [Antigravity CLI](https://antigravity.google/product/antigravity-cli). Gemini runs through Antigravity CLI (`agy`) because Google moved personal plans there from Gemini CLI in June 2026.

## How a debate works

1. Agents write opening views in parallel, without seeing each other.
2. Each round, every agent reads the discussion so far, thinks independently, and answers in parallel. Each holds or revises its position, and can search the web and cite sources.
3. A moderator, in a separate context, reports a possible shared answer, who is aligned with it, and what is still open. That report feeds the next round.
4. You can add your thoughts after the opening views and after each round. The debate waits: send a comment and every agent reads it before answering again, or continue without one. The moderator sees your comments but never counts them as a vote. If you are in another window, you get a system notification when the debate needs you, including when an agent fails.
5. Rounds repeat until the agents are aligned, you end the debate, or it reaches the round limit if you set one.

The app counts the moderator's verdicts against your rule: unanimous or majority.

Every turn uses your plan limits. Each round makes one call per agent plus one for the moderator. With no round limit, a debate that never converges goes on until you end it. When output is piped, nobody can comment, so rounds run back to back.

## Desktop app

```sh
bun run desktop           # build and open
bun run desktop:package   # make release/Consensus-darwin-arm64/Consensus.app
```

Drag the packaged app to Applications if you like. It is signed for your own Mac only; sharing it needs an Apple Developer certificate and notarization.

The app uses the same logins, remembered lineup and saved debates as the terminal version. During a debate, everyone's position stays visible on the left and one answer is open on the right. Click an agent or its character to read it, or use `↑` `↓` for agents, `←` `→` for rounds and `Space` to scroll. **All rounds** shows everything one agent has said. New answers get a dot and never move what you are reading.

Past debates are in the sidebar. Search (`⌘F`) looks through titles, topics, file names, answers and reports, ignoring case and accents. Right-click a debate, or use its `…` button, to rename, pin, archive or delete it. Deleting moves it to the Trash. `⌘N` starts a new debate and `⌘B` hides the sidebar.

## Files

Add files, or drop them on the window, and every agent reads them before each turn and cites them by name. In the terminal, repeat `--file`:

```sh
bun start --file plan.md --file budget.pdf              # then the setup screen
bun start run -f notes.docx -a claude:haiku -a codex:luna "Which option should we pick?"
```

- Works with any text format (notes, code, CSV, JSON), PDF and Word `.docx`. Images and scanned PDFs are not supported.
- Up to 20 files and 300,000 characters in total. Files over the limit are refused, never cut short.
- The text is sent on every agent turn, so large files use up plan limits faster.
- The text goes to each agent's provider. Agents are told to keep it out of web searches, but that is not a guarantee: turn web access off for confidential files.
- Saved debates record file names and sizes, not contents. Agents may still quote a file in the transcript.

## Terminal

```sh
bun start                 # setup screen
bun start demo            # preview the show; no sign-in or plan usage
bun start models          # subscriptions, models and reasoning levels
bun start run -a claude:sonnet:high -a codex:gpt-6.2-sol:medium:skeptic "Tabs or spaces?"
```

On the setup screen, use the arrow keys to move and Enter to change a value. Your last lineup is remembered.

The debate plays out on a stage: each agent is an animal, one per seat, around a table with the moderator, and show who is thinking, searching, speaking or aligned. Answers appear below, one page per step. Debate mode uses the terminal width for the stage and comparison columns. The stage needs a colour terminal and 30 rows in Debate or 24 in Theatre. At 42 rows Theatre enlarges the stage and doubles the characters when seats are wide enough.

In setup, choose **Debate → Language**. Press Enter and type to filter (e.g. `Portuguese`), then select Portugal or Brazil. Your choice is remembered when you start a debate and applies to all agents and the moderator. Choose **Auto** to match each new topic. The optional `--lang pt-PT` flag overrides the choice for one run. When a language is detected or specified, substantial mismatches trigger one automatic retry (an extra provider call). Reports are buffered for this check. Detection is heuristic; ambiguous topics fall back to prompt instructions alone.

| Key | Action |
|---|---|
| `←` `→` | look back through earlier steps |
| `↑` `↓` | scroll the page |
| `l` | jump to the latest step |
| `v` | show or hide the stage |
| `t` | switch between Theatre and Debate |
| `f` / `Esc` | enter / leave Reader without following new rounds |
| `Tab` | focus the next speaker in Reader |
| `c` | between rounds, write your thoughts (`Enter` sends, `Esc` goes back) |
| `Enter` | between rounds, continue without a comment |
| `p` | pause or resume |
| `s` | end the debate and write a summary |
| `q` | stop now, or close a finished debate |

Debates are saved in `~/.consensus/debates` as `transcript.md` and `events.jsonl`.

## Subscriptions and safety

Consensus runs the official, unmodified CLIs already on your machine. It never reads or stores login tokens.

Agents run in an empty temporary folder and can use the web but nothing else: no shell, files, or MCP servers. Codex also runs in a read-only sandbox, and any turn that runs another tool is aborted. Gemini agents get web search only, not page reading, and the same abort applies. Turn web access off per debate on the setup screen or with `--no-web`. The moderator never browses.

Agents read pages they choose themselves, so treat sourced claims as leads to check. Your topic can end up in search queries, so turn web access off for private subjects.

Attached files are read by the app, which passes only their text to agents. Agents still cannot open files themselves.

Codex still loads your global `~/.codex/AGENTS.md`; agents are told to ignore it. Antigravity CLI may do the same with your `~/.gemini/GEMINI.md`, and it keeps its own history of every turn (`agy conversations list`).

This project is not affiliated with Anthropic, OpenAI or Google. Product names are used only to say which service an agent runs on. Their terms limit how third-party apps may use subscription logins, so check that your use complies: [Anthropic](https://code.claude.com/docs/en/legal-and-compliance), [OpenAI](https://learn.chatgpt.com/docs/app-server), [Google](https://antigravity.google/terms).

## Develop

```sh
bun test
bun run typecheck
```

`src/engine.ts` has no UI or provider dependencies; the terminal (`src/cli.ts`) and the desktop app (`desktop/`) both drive it. Set `CONSENSUS_HOME` to keep test data out of `~/.consensus`.
