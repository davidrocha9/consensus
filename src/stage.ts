import { mix, paintStage, type Rgb, type Scene } from "./scene.ts";
import { truncate, width } from "./text.ts";

const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM ?? "");
function code(c: Rgb, background: boolean): string {
  const base = background ? 48 : 38;
  if (truecolor) return `${base};2;${c.join(";")}`;
  const [r, g, b] = c.map((v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)))) as [number, number, number];
  return `${base};5;${16 + 36 * r + 6 * g + b}`;
}

interface Cell { text: string; fg: Rgb; bg: Rgb; bold: boolean }

/** Lays the labels over the picture, centred on their column and kept on screen. */
function cellsOf(scene: Scene): Map<number, Cell> {
  const cells = new Map<number, Cell>();
  for (const { x: center, row, before, text: body, max, after, fg, bg, bold } of scene.labels) {
    if (row < 0 || row >= scene.rows) continue;
    const text = `${before}${truncate(body, max)}${after}`;
    let x = Math.max(0, Math.min(scene.width - width(text), Math.round(center - width(text) / 2)));
    let i = 0;
    for (const { segment } of new Intl.Segmenter().segment(text)) {
      const size = width(segment);
      if (x + size > scene.width) break;
      const color = typeof fg === "function" ? fg(i++) : fg;
      const back = bg ?? mix(scene.get(x, row * 2), scene.get(x, row * 2 + 1), 0.5);
      cells.set(row * scene.width + x, { text: segment, fg: color, bg: back, bold });
      if (size === 2) cells.set(row * scene.width + x + 1, { text: "", fg: color, bg: back, bold });
      x += size;
    }
  }
  return cells;
}

export function renderStage(...args: Parameters<typeof paintStage>): string[] {
  const scene = paintStage(...args);
  const cells = cellsOf(scene);
  return Array.from({ length: scene.rows }, (_, row) => {
    let out = "";
    let last = "";
    for (let x = 0; x < scene.width; x++) {
      const cell = cells.get(row * scene.width + x)
        ?? { text: "▄", fg: scene.get(x, row * 2 + 1), bg: scene.get(x, row * 2), bold: false };
      const style = `\x1b[${cell.bold ? 1 : 22};${code(cell.fg, false)};${code(cell.bg, true)}m`;
      if (style !== last) out += style;
      last = style;
      out += cell.text;
    }
    return out + "\x1b[0m";
  });
}
