// No terminal or Node imports here: the desktop window draws this scene too.

export type Mood = "idle" | "think" | "search" | "talk" | "sleep" | "error" | "cheer" | "gone";
export type Rgb = readonly [number, number, number];
export interface Seat {
  kind: "claude" | "codex" | "host";
  name: string;
  color: Rgb;
  mood: Mood;
  /** Short line above the character's head. */
  bubble?: string;
  /** Alignment light on the nameplate. */
  aligned?: boolean;
}

/** Nameplate colours, in seat order. */
export const PLATES: Rgb[] = [[90, 214, 225], [232, 130, 220], [240, 210, 90], [120, 215, 130], [120, 165, 255], [245, 120, 115]];

// Each character is one pixel; terminal cells show two stacked pixels with a half block.
// E eye, M mouth, K bow tie or accent in the agent's own colour, "." transparent.
export const SPRITES: Record<Seat["kind"], { pixels: string[]; colors: Record<string, Rgb> }> = {
  claude: {
    pixels: [
      "...........",
      ".ooooooooo.",
      ".OOOOOOOOO.",
      ".OOEOOOEOO.",
      ".OOEOOOEOO.",
      "OOOOOOOOOOO",
      "OOOOMMMOOOO",
      ".OOOOOOOOO.",
      ".OOKKKKKOO.",
      ".OOOOOOOOO.",
      ".O.O...O.O.",
    ],
    colors: { O: [217, 119, 87], o: [235, 148, 115] },
  },
  codex: {
    pixels: [
      "...ooooo...",
      ".ooooooooo.",
      "oOOOOOOOOOo",
      "OOEOOOOOOOO",
      "OOOEOOOOOOO",
      "OOEOOMMMOOO",
      "OOOOOOOOOOO",
      "POOOOOOOOOP",
      ".POKKKKKOP.",
      "..PPPPPPP..",
      "..PPPPPPP..",
    ],
    colors: { o: [142, 162, 255], O: [96, 110, 245], P: [74, 78, 205] },
  },
  host: {
    pixels: [
      ".....Y.....",
      ".....S.....",
      "..SSSSSSS..",
      ".SVVVVVVVS.",
      "HSVEVVVEVSH",
      "HSVVVVVVVSH",
      ".SVVMMMVVS.",
      "..SSSSSSS..",
      "..TKKTKKT..",
      ".TTTKKKTTT.",
      ".TTTTWTTTT.",
    ],
    colors: { S: [205, 211, 224], V: [28, 34, 56], H: [240, 180, 60], Y: [255, 90, 90], T: [46, 50, 78], W: [240, 240, 245] },
  },
};
const SPRITE_WIDTH = 11;
const SPRITE_HEIGHT = 11;
export const MIN_SLOT = SPRITE_WIDTH + 1;

const INK: Rgb = [24, 20, 30];
const WHITE: Rgb = [245, 243, 238];
const GOLD: Rgb = [255, 205, 90];
const GREEN: Rgb = [80, 220, 130];
const RED: Rgb = [245, 95, 95];
const CONFETTI: Rgb[] = [GOLD, GREEN, RED, [110, 170, 255], [220, 130, 255]];

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as unknown as Rgb;
/** Stable pseudo-random value in 0..1, so frames differ only by time. */
const noise = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Text over the picture. Each host draws it in its own way: terminal cells, or real type on the desktop. */
export interface Label {
  /** Centre column and terminal row (two pixels tall). */
  x: number;
  row: number;
  before: string;
  /** Shortened to `max` columns when it does not fit. */
  text: string;
  max: number;
  after: string;
  fg: Rgb | ((i: number) => Rgb);
  bg?: Rgb;
  bold: boolean;
}

export class Scene {
  private pixels: Rgb[];
  readonly labels: Label[] = [];
  readonly width: number;
  readonly rows: number;
  constructor(width: number, rows: number, fill: (x: number, y: number) => Rgb) {
    this.width = width;
    this.rows = rows;
    this.pixels = Array.from({ length: width * rows * 2 }, (_, i) => fill(i % width, Math.floor(i / width)));
  }
  set(x: number, y: number, color: Rgb) {
    if (x >= 0 && x < this.width && y >= 0 && y < this.rows * 2) this.pixels[y * this.width + x] = color;
  }
  get = (x: number, y: number) => this.pixels[y * this.width + x]!;
  text(x: number, row: number, text: string, fg: Label["fg"], more: Partial<Label> = {}) {
    this.labels.push({ x, row, text, fg, before: "", after: "", max: Infinity, bold: false, ...more });
  }
}

/** Host in the middle, agents fanned out on both sides in order. */
export function seating(count: number, size: number): { slot: number; centers: number[] } {
  const left = Math.ceil(count / 2);
  const slot = Math.floor(size / (2 * left + 1));
  const middle = Math.floor(size / 2);
  return { slot, centers: Array.from({ length: count }, (_, i) => middle + (i < left ? i - left : i - left + 1) * slot) };
}

export const stageRows = (compact: boolean) => (compact ? 11 : 15);
export const stageFits = (agents: number, columns: number) => seating(agents, columns).slot >= MIN_SLOT;

export function paintStage(agents: Seat[], host: Seat, sign: string, size: number, compact: boolean, now: number, theatre = false): Scene {
  const { slot, centers } = seating(agents.length, size);
  const scale = theatre && slot >= 2 * MIN_SLOT + 1 ? 2 : 1;
  const rows = scale === 2 ? 23 : stageRows(compact);
  const middle = Math.floor(size / 2);
  const seats = [...agents.map((seat, i) => ({ seat, x: centers[i]!, i })), { seat: host, x: middle, i: agents.length }];
  const lit = seats.filter(({ seat }) => ["think", "search", "talk", "cheer"].includes(seat.mood));
  const party = host.mood === "cheer";

  const table = { x: middle, y: rows * 2 - (compact ? 6 : 9), rx: Math.min(size * 0.47, slot * (agents.length / 2 + 0.95)), ry: compact ? 3 : 5 };
  const canvas = new Scene(size, rows, (x, y) => {
    // Curtains at the edges, spotlights on whoever is busy.
    const edge = Math.min(x, size - 1 - x);
    if (edge < 4) return [[120, 22, 38], [160, 34, 50], [135, 26, 42], [92, 16, 30]][(edge + Math.floor(y / 9)) % 4] as unknown as Rgb;
    const base = mix([26, 20, 48], [50, 32, 74], y / (rows * 2));
    const beam = lit.some((s) => Math.abs(x - s.x) < 3 + y * 0.22);
    return beam ? mix(base, party ? GOLD : [150, 140, 220], party ? 0.22 : 0.2) : base;
  });

  const depth = (x: number) => Math.sqrt(Math.max(0, 1 - ((x - table.x) / table.rx) ** 2));
  const seated = (x: number) => Math.round(table.y - table.ry * depth(x)) + 2;

  for (const { seat, x, i } of seats) {
    const jump = seat.mood === "cheer" ? Math.round(Math.abs(Math.sin(now / 160 + i)) * 2) : seat.mood === "think" && Math.floor(now / 600 + i) % 2 ? 1 : 0;
    const reaction = seat.mood === "idle" && seat.aligned !== undefined && Math.floor(now / 260) % 8 === 0;
    const shake = reaction && !seat.aligned ? 1 : 0;
    const nod = reaction && seat.aligned ? 1 : 0;
    const left = x - Math.floor(SPRITE_WIDTH * scale / 2) + shake;
    const top = seated(x) - SPRITE_HEIGHT * scale - jump + nod;
    drawCharacter(canvas, seat, left, top, now + i * 700, scale);
  }

  // The table hides the lower part of whoever sits behind it.
  for (let x = 0; x < size; x++) {
    const half = table.ry * depth(x);
    if (half <= 0) continue;
    const from = Math.round(table.y - half);
    const to = Math.round(table.y + half);
    for (let y = from; y <= to; y++) {
      const inner = ((x - table.x) / (table.rx * 0.8)) ** 2 + ((y - table.y) / (table.ry * 0.62)) ** 2 < 1;
      canvas.set(x, y, y === from ? [226, 160, 96] : inner ? [176, 112, 64] : [196, 130, 76]);
    }
    for (let y = to + 1; y <= to + 3; y++) canvas.set(x, y, y === to + 1 ? [130, 76, 44] : [98, 56, 36]);
  }

  if (party) {
    for (let i = 0; i < size / 2; i++) {
      const y = (noise(i + 99) * rows * 2 + (now / 1000) * (5 + noise(i) * 7)) % (rows * 2);
      canvas.set(Math.floor(noise(i + 7) * size + Math.sin(now / 400 + i) * 1.5), Math.floor(y), CONFETTI[i % CONFETTI.length]!);
    }
  }

  if (!compact) {
    const step = Math.floor(now / 300);
    for (let x = 5; x < size - 5; x += 3) canvas.text(x + 0.5, 0, "•", (Math.floor(x / 3) + step) % 3 ? [120, 92, 50] : GOLD);
    canvas.text(middle, 0, sign, INK, { before: "  ", after: "  ", max: size - 16, bg: GOLD, bold: true });
  }

  for (const { seat, x } of seats) {
    const head = Math.floor((seated(x) - SPRITE_HEIGHT * scale) / 2) - 1;
    const bubble = bubbleText(seat, slot - 1, now);
    if (bubble.text) {
      const dark = seat.mood === "think" || seat.mood === "sleep" || seat.mood === "idle" && seat.aligned === undefined;
      const back = seat.mood === "error" ? GOLD : seat.mood === "idle" && seat.aligned !== undefined ? (seat.aligned ? GREEN : RED) : dark ? undefined : WHITE;
      const pulse = Math.floor(now / 250) % 4;
      const gap = dark ? "" : " ";
      canvas.text(x, head, bubble.text, dark ? (i) => (seat.mood === "think" && i < 5 ? (i / 2 === pulse ? WHITE : [130, 120, 170]) : [200, 192, 225]) : INK, { ...bubble, before: gap, after: gap, bg: back, bold: !dark });
    }
    const plate = Math.floor((seated(x) + 1) / 2);
    const light = seat.kind === "host" ? "" : "● ";
    const lamp = seat.aligned === undefined ? mix(INK, seat.color, 0.45) : seat.aligned ? [0, 110, 50] as Rgb : [170, 10, 20] as Rgb;
    const back = seat.mood === "gone" ? [90, 86, 100] as Rgb : seat.color;
    canvas.text(x, plate, seat.name, (i) => (light && i === 1 ? lamp : INK), { before: ` ${light}`, after: " ", max: slot - 3 - light.length, bg: back, bold: true });
  }
  return canvas;
}

function bubbleText(seat: Seat, max: number, now: number): { text: string; max: number } {
  const text = seat.bubble ?? "";
  if (seat.mood === "think") return { text: `● ● ●${text && max >= 11 ? ` ${text}` : ""}`, max };
  if (seat.mood === "sleep") return { text: ["z", "z Z", "z Z z"][Math.floor(now / 500) % 3]!, max };
  return { text, max: max - 2 };
}

function drawCharacter(canvas: Scene, { kind, mood, color }: Seat, left: number, top: number, now: number, scale: number) {
  const pixel = (x: number, y: number, ink: Rgb) => {
    for (let dx = 0; dx < scale; dx++) for (let dy = 0; dy < scale; dy++) {
      canvas.set(left + x * scale + dx, top + y * scale + dy, ink);
    }
  };
  const { pixels, colors } = SPRITES[kind];
  const blink = mood === "sleep" || mood === "gone" || (mood === "idle" && now % 3600 < 160);
  const look = mood === "search" || (kind === "host" && mood === "think") ? [-1, 0, 1, 0][Math.floor(now / 350) % 4]! : 0;
  const lift = mood === "think" && kind !== "host" ? -1 : 0;
  const talking = mood === "talk" && Math.floor(now / 170) % 2 === 0;
  const eye: Rgb = kind === "claude" ? INK : kind === "codex" ? WHITE : mood === "error" ? GOLD : [120, 230, 255];
  const body = colors.O ?? colors.V!;
  const paint = (c: Rgb): Rgb => (mood === "gone" ? mix([70, 66, 84], c, 0.15) : c);

  pixels.forEach((line, y) => [...line].forEach((p, x) => {
    if (p === ".") return;
    const under = p === "E" || p === "M" ? body : p === "K" ? color : p === "Y" && Math.floor(now / 400) % 2 ? mix(colors.Y!, INK, 0.5) : colors[p]!;
    pixel(x, y, paint(under));
  }));
  pixels.forEach((line, y) => [...line].forEach((p, x) => {
    if (p === "E") {
      // Closed eyes are a single dash on the lower eye row.
      const closed = blink && kind !== "codex";
      if (closed && line === pixels[y + 1]) return;
      pixel(x + look, y + (closed ? 0 : lift), paint(closed ? mix(eye, body, 0.45) : blink ? mix(eye, body, 0.6) : eye));
    } else if (p === "M") {
      const middle = x === line.indexOf("M") + 1;
      if (kind === "codex") {
        // The mouth is a terminal cursor: it blinks when idle and runs while busy.
        const on = mood === "talk" ? talking || middle : mood === "think" ? Math.floor(now / 250) % 3 === x - line.indexOf("M") : Math.floor(now / 500) % 2 === 0;
        if (on || mood === "cheer") pixel(x, y, paint(eye));
      } else if (talking || mood === "cheer" || (middle && (mood === "error" || mood === "talk"))) {
        pixel(x, y, paint(eye));
      }
    }
  }));
  if (mood === "cheer") {
    for (const x of [-1, SPRITE_WIDTH]) for (const y of [2, 3, 4]) pixel(x, y, colors.O ?? colors.S!);
  }
}
