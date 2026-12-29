import type { Setup } from "../src/last-setup.ts";
import type { Connection, DebateConfig, DebateEvent, FailureChoice, Outcome, ProviderId } from "../src/types.ts";

/** A file as the window sees it. The text stays in the main process. */
export interface FileInfo { name: string; characters: number }
export interface Files { files: FileInfo[]; errors: string[] }
export type ShownConfig = Omit<DebateConfig, "files"> & { files?: FileInfo[] };
export interface Timed { at: number; event: DebateEvent }
/** What the user can change about a saved debate. */
export interface Label { title?: string; pinned?: boolean; archived?: boolean }
export interface Past extends Label { id: string; topic: string; at: number; outcome?: Outcome }
/** The snippet is missing when the title itself matches. */
export interface Match { id: string; snippet?: string }
export type PastAction = "rename" | "pin" | "archive" | "reveal" | "delete";

export type Update =
  | { kind: "started"; id?: string; config: ShownConfig }
  | { kind: "event"; at: number; event: DebateEvent }
  /** The user clicked a notification about the running debate. */
  | { kind: "show" }
  /** `error` is set when the debate broke down instead of ending. */
  | { kind: "finished"; error?: string };

export type Control = "pause" | "resume" | "finish" | "stop";

/** Everything the window may ask of the main process. */
export interface Api {
  connect(): Promise<{ connections: Connection[]; saved: Partial<Setup> }>;
  signIn(provider: ProviderId): Promise<void>;
  chooseFiles(): Promise<Files>;
  addPaths(paths: string[]): Promise<Files>;
  removeFile(name: string): Promise<Files>;
  start(topic: string, setup: Setup): Promise<void>;
  demo(): Promise<void>;
  control(action: Control): Promise<void>;
  resolveFailure(choice: FailureChoice): Promise<void>;
  /** Moves on to the next round, with the user's thoughts on the last one if there are any. */
  comment(text: string): Promise<void>;
  history(): Promise<Past[]>;
  open(id: string): Promise<{ config: ShownConfig; events: Timed[] }>;
  search(query: string): Promise<Match[]>;
  label(id: string, change: Label): Promise<void>;
  /** Shows the native menu and resolves to the choice, if any. */
  menu(past: Label, running: boolean): Promise<PastAction | undefined>;
  /** Asks first, then moves the debate to the Trash. Resolves to whether it was deleted. */
  remove(id: string): Promise<boolean>;
  reveal(id: string): Promise<void>;
  openLink(url: string): Promise<void>;
}

export interface Bridge extends Api {
  onUpdate(listener: (update: Update) => void): void;
  /** Dropped files carry no path until the preload script resolves it. */
  addDropped(files: File[]): Promise<Files>;
}

export const METHODS = ["connect", "signIn", "chooseFiles", "addPaths", "removeFile", "start", "demo", "control",
  "resolveFailure", "comment", "history", "open", "search", "label", "menu", "remove", "reveal", "openLink"] as const satisfies (keyof Api)[];
