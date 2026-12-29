export interface Section { heading?: string; body: string }

const URL_PATTERN = /https?:\/\/[^\s<>"\])]+/g;
const trimUrl = (url: string) => url.replace(/[.,;:!?]+$/, "");

/** Reports use plain or bold heading lines, in the language of the debate. */
export function parseReport(text: string): Section[] {
  const sections: Section[] = [];
  for (const line of text.trim().split("\n")) {
    const plain = line.trim().replace(/^#+\s*|\*\*/g, "").replace(/:$/, "").trim();
    if (plain && plain.length <= 48 && !/[.!?;,]|https?:/.test(plain)) sections.push({ heading: plain, body: "" });
    else if (sections.length) sections.at(-1)!.body += `${line}\n`;
    else if (plain) sections.push({ body: `${line}\n` });
  }
  return sections.map((s) => ({ ...s, body: s.body.trim() })).filter((s) => s.body);
}

/** Splits an answer into a headline and the detail behind it. Nothing is dropped except links, which are listed as sources. */
export function splitAnswer(answer: string): { headline: string; detail: string } {
  const text = answer.replace(/\s*\(\s*https?:\/\/[^\s)]+\s*\)/g, "").replace(URL_PATTERN, (url) => url.slice(trimUrl(url).length)).replace(/\s+/g, " ").trim();
  const [first] = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text);
  let headline = first?.segment.trim() ?? "";
  let detail = text.slice(headline.length).trim();
  if (headline.length > 110) {
    const cut = [...headline.matchAll(/[:;]\s/g)].map((m) => m.index).find((at) => at >= 30);
    if (cut !== undefined) {
      const rest = headline.slice(cut + 1).trim();
      detail = `${rest[0]!.toUpperCase()}${rest.slice(1)} ${detail}`.trim();
      headline = `${headline.slice(0, cut)}.`;
    }
  }
  return { headline, detail };
}

/** Every page cited, once each, in order. */
export const sourcesIn = (...texts: (string | undefined)[]) =>
  [...new Set(texts.flatMap((text) => text?.match(URL_PATTERN) ?? []).map(trimUrl))];
