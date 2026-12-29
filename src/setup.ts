import { spawnSync } from "node:child_process";
import * as p from "@clack/prompts";
import { LOGIN } from "./options.ts";
import type { Connection, Provider } from "./types.ts";

export class Cancelled extends Error {}

async function ask<T>(prompt: Promise<T>): Promise<Exclude<T, symbol>> {
  const value = await prompt;
  if (p.isCancel(value)) throw new Cancelled();
  return value as Exclude<T, symbol>;
}

export const describe = (c: Connection) =>
  `${c.state === "ready" ? "✓" : "✗"} ${c.label}: ${c.detail}${c.state === "ready" ? `, ${c.models.length} models` : ""}`;

/** Finds existing CLI logins and offers the official login for any that are signed out. */
export async function connect(providers: Provider[]): Promise<Connection[]> {
  const spinner = p.spinner();
  spinner.start("Looking for your Claude, Codex and Gemini subscriptions");
  const connections = await Promise.all(providers.map((provider) => provider.connect()));
  spinner.stop("Subscriptions");
  for (const [i, connection] of connections.entries()) {
    if (connection.state === "ready") {
      (connection.metered ? p.log.warn : p.log.success)(describe(connection));
      continue;
    }
    p.log.warn(describe(connection));
    const login = LOGIN[connection.provider];
    if (connection.state === "missing") p.log.info(`Install it from ${login.install}`);
    if (connection.state !== "signed-out") continue;
    if (!(await ask(p.confirm({ message: `Sign in to ${connection.label} now?` })))) continue;
    spawnSync(login.command, login.args, { stdio: "inherit" });
    connections[i] = await providers[i]!.connect();
    p.log.info(describe(connections[i]!));
  }
  return connections;
}
