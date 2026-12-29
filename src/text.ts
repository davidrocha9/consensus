import { stripVTControlCharacters, styleText } from "node:util";

/** Model output is untrusted: remove escape sequences and control characters before printing. */
export const clean = (text: string) =>
  stripVTControlCharacters(text).replace(/\t/g, "  ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "");

const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;

export function width(text: string): number {
  let total = 0;
  for (const { segment } of segments.segment(stripVTControlCharacters(text))) total += WIDE.test(segment) ? 2 : 1;
  return total;
}

/** Plain text only; style after truncating. */
export function truncate(text: string, max: number): string {
  if (width(text) <= max) return text;
  let out = "";
  let used = 1;
  for (const { segment } of segments.segment(text)) {
    used += width(segment);
    if (used > max) break;
    out += segment;
  }
  return out + "…";
}

export function wrap(text: string, max: number): string[] {
  return text.split("\n").flatMap((line) => {
    const rows: string[] = [];
    let row = "";
    for (let word of line.split(/(?<=\s)/)) {
      if (row && width(row + word.trimEnd()) > max) {
        rows.push(row.trimEnd());
        row = "";
      }
      while (width(word.trimEnd()) > max) {
        let head = "";
        for (const { segment } of segments.segment(word)) {
          if (width(head + segment) > max) break;
          head += segment;
        }
        if (!head) break;
        rows.push(head);
        word = word.slice(head.length);
      }
      row += word;
    }
    return [...rows, row.trimEnd()];
  });
}

export type Style = Parameters<typeof styleText>[0];
// Bun's styleText colours even when output is redirected, so check here.
export const colour = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
export const paint = (style: Style, text: string) => (colour ? styleText(style, text) : text);
