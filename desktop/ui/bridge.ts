import type { Bridge } from "../api.ts";

export const api = (globalThis as unknown as { consensus: Bridge }).consensus;

/** Electron wraps errors from the main process in its own wording. */
export const reason = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '\w+': (?:\w*Error: )?/, "");
