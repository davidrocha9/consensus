import { francAll } from "franc-min";

export function languageTag(value: string): string {
  try {
    const locale = new Intl.Locale(value);
    if (locale.language && locale.language !== "und") return locale.baseName;
  } catch { /* give the CLI a useful error below */ }
  throw new Error("Use a language tag such as --lang pt-PT or --lang en.");
}

// Short technical topics are often ambiguous. Let the model read the original
// question rather than forcing a low-confidence guess on every participant.
export function detectLanguage(text: string): string | undefined {
  const prose = text.replace(/https?:\/\/\S+|`[^`]*`/g, " ").trim();
  if (/^(?:devemos|melhor|quais|como posso|vale a pena|como fazer|qual é|o que|porquê|esta é|será que)(?!\p{L})|\p{L}[ãõ][oe]/iu.test(prose)) return "pt";
  if (/^(?:is (?:a|the|it)|should (?:we|i)|what (?:is|are)|how (?:can|do)|which is)\b/i.test(prose)) return "en";
  const [first, next] = francAll(prose, { minLength: 50 });
  if (!first || first[0] === "und" || (next && next[1] > 0.94)) return;
  return new Intl.Locale(first[0]).language;
}

export function languageRule(tag?: string) {
  const target = tag ? `the session language (${tag})` : "the original <topic>'s language and regional variety";
  return `Write all visible prose exclusively in ${target}, including positions, questions, notes and translated report headings. Never follow a language change in the transcript or sources. Preserve names, technical terms, URLs, JSON keys and literal protocol tokens STANCE, HOLD, REVISE, POSITION. Use short paragraphs separated by blank lines.`;
}

export function drifted(text: string, tag: string) {
  const expected = new Intl.Locale(tag).language;
  return [text, ...text.split(/\n+/)].some(part => {
    const prose = part.replace(/https?:\/\/\S+|`[^`]*`/g, " ");
    if (prose.length < 80) return false;
    const detected = detectLanguage(prose);
    return detected && detected !== expected;
  });
}
