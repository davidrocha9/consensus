import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** Apps opened from Finder get a bare PATH, so ask the login shell where the user's CLIs live. */
export async function useShellPath() {
  const mark = "__CONSENSUS_PATH__";
  const fromShell = process.platform === "win32" ? "" : await new Promise<string>((resolve) => {
    // Shell startup files may print anything, hence the markers. They may also hang, hence the timeout.
    const child = execFile(process.env.SHELL || "/bin/zsh", ["-ilc", `printf '${mark}%s${mark}' "$PATH"`], { timeout: 5000 },
      (_, stdout) => resolve(stdout.split(mark)[1] ?? ""));
    child.stdin?.end();
  });
  const usual = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  process.env.PATH = [...new Set([...fromShell.split(delimiter), ...(process.env.PATH ?? "").split(delimiter), ...usual])]
    .filter(Boolean).join(delimiter);
}
