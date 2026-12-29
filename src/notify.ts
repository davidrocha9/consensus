import { spawn } from "node:child_process";

/** Shows a system notification from the terminal. Text is passed as arguments, never as script. */
export function notify(title: string, body: string) {
  const [command, args] = process.platform === "darwin"
    ? ["osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv) sound name \"Glass\"", "-e", "end run", "--", title, body]] as const
    : ["notify-send", ["--", title, body]] as const;
  // A missing notifier must not disturb the debate.
  spawn(command, args, { stdio: "ignore" }).on("error", () => {}).unref();
}
