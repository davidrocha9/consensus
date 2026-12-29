import { clock, OUTCOMES } from "./options.ts";
import { PLATES, type Mood, type Seat } from "./scene.ts";
import { MODERATOR, type DebateEvent, type Outcome, type ProviderId } from "./types.ts";

const TALK_MS = 5000;

/** What the stage needs to know about one participant. The moderator has no provider. */
export interface Performer {
  id: string;
  name: string;
  provider?: ProviderId;
  position: string;
  startedAt?: number;
  answeredAt?: number;
  revised?: boolean;
  lookup?: string;
  agrees?: boolean;
  dropped?: boolean;
}

export interface Show {
  phase: Extract<DebateEvent, { type: "phase" }>["phase"];
  outcome?: Outcome;
  paused?: boolean;
  /** Who is waiting for the user after an error. */
  failed?: string;
  tally?: { accepted: number; total: number };
}

/** Turns debate state into what each character on stage is doing. */
export function seatOf(row: Performer, index: number, { phase, outcome, paused, failed, tally }: Show, now: number): Seat {
  const host = row.id === MODERATOR;
  const thinking = row.startedAt !== undefined;
  const talking = !thinking && row.answeredAt !== undefined && now - row.answeredAt < TALK_MS;
  const last = phase === "check" || phase === "report" || outcome;
  let mood: Mood = "idle";
  let bubble = "";
  if (row.dropped) mood = "gone";
  else if (failed === row.id) (mood = "error"), (bubble = "! needs help");
  else if (outcome === "consensus") (mood = "cheer"), (bubble = host ? "Consensus!" : "✓ agreed");
  else if (thinking && row.lookup) (mood = "search"), (bubble = `⌕ ${row.lookup.replace(/^https?:\/\/(www\.)?/, "")}`);
  else if (thinking && host) (mood = phase === "report" ? "talk" : "think"), (bubble = phase === "report" ? "The verdict…" : clock(now - row.startedAt!));
  else if (thinking) (mood = "think"), (bubble = clock(now - row.startedAt!));
  else if (paused) mood = "sleep";
  else if (talking) (mood = "talk"), (bubble = row.revised ? `↻ ${row.position}` : row.position);
  else if (host) bubble = outcome ? OUTCOMES[outcome] : tally ? `${tally.accepted} of ${tally.total} aligned` : "Welcome!";
  else if (last && row.agrees !== undefined) bubble = row.agrees ? "✓ aligned" : "✗ not yet";
  return {
    kind: host ? "host" : row.provider!, name: row.name, color: host ? [214, 218, 230] : PLATES[index % PLATES.length]!,
    mood, bubble, aligned: row.dropped ? undefined : row.agrees,
  };
}
