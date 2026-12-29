import type { Connection, Provider, ProviderId } from "../types.ts";
import { ClaudeProvider } from "./claude.ts";
import { CodexProvider } from "./codex.ts";
import { GeminiProvider } from "./gemini.ts";

export type Providers = Record<ProviderId, Provider>;
export const createProviders = (): Providers => ({ claude: new ClaudeProvider(), codex: new CodexProvider(), gemini: new GeminiProvider() });
export const connectAll = (providers: Providers): Promise<Connection[]> => Promise.all(Object.values(providers).map((p) => p.connect()));
export const closeAll = (providers: Providers) => Object.values(providers).forEach((p) => p.close());
