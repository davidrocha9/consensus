import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const children = new Set<ChildProcess>();
let sandbox: string | undefined;

/** Agents run in an empty folder so no project files or instructions reach them. */
export function emptyDir(): string {
  sandbox ??= mkdtempSync(join(tmpdir(), "consensus-"));
  return sandbox;
}

/** Stops every CLI still running. Safe to call more than once. */
export function cleanup() {
  for (const child of children) child.kill();
  if (sandbox) rmSync(sandbox, { recursive: true, force: true });
  sandbox = undefined;
}
process.on("exit", cleanup);

export function start(command: string, args: string[], onLine: (message: any) => void, cwd = emptyDir()) {
  const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
  children.add(child);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
  child.stdin.on("error", () => {}); // reported through "exit"
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // CLIs may print non-JSON notices
    }
    onLine(message);
  });
  const exited = new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
    child.on("error", (e) => (children.delete(child), reject(e)));
    child.on("close", (code) => (children.delete(child), resolve({ code, stderr: stderr.trim() })));
  });
  return { child, exited, send: (m: object) => child.stdin.write(JSON.stringify(m) + "\n") };
}

export function run(command: string, args: string[]) {
  return new Promise<{ ok: boolean; missing: boolean; stdout: string; stderr: string }>((resolve) => {
    execFile(command, args, { cwd: emptyDir(), timeout: 20_000 }, (error, stdout, stderr) =>
      resolve({ ok: !error, missing: error?.code === "ENOENT", stdout, stderr }),
    );
  });
}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export const TURN_TIMEOUT = 15 * 60_000;
