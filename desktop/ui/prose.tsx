import type { ComponentChildren } from "preact";
import { api } from "./bridge.ts";

const TOKENS = /(\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"\]]+|\*\*[^*\n]+\*\*|\[[^\]\n]{1,120}\])/g;

/** Model output is untrusted, so it is only ever placed as text; links open in the browser. */
export function Prose({ text, files = [] }: { text: string; files?: string[] }) {
  const inline = (line: string): ComponentChildren[] => line.split(TOKENS).map((part) => {
    if (/^\(?https?:/.test(part)) {
      const bare = part.startsWith("(") ? part.slice(1, -1) : part;
      const url = bare.replace(/[).,;:!?]+$/, "");
      return <><Link url={url} />{bare.slice(url.length)}</>;
    }
    if (part.startsWith("**") && part.length > 4) return <strong>{part.slice(2, -2)}</strong>;
    if (part.startsWith("[") && files.some((name) => part.includes(name))) return <span class="cite">{part.slice(1, -1)}</span>;
    return part;
  });
  // A link on its own line belongs to the paragraph above it.
  const paragraphs = text.trim().replace(/\n+(?=\(?https?:\/\/\S+\s*(?:\n|$))/g, " ").split(/\n+/);
  return <div class="prose">{paragraphs.map((line) => <p>{inline(line)}</p>)}</div>;
}

/** Shows the site in running text, or the whole address in a list. */
export function Link({ url, full = false }: { url: string; full?: boolean }) {
  let label = url;
  try {
    const { hostname, pathname } = new URL(url);
    label = hostname.replace(/^www\./, "") + (full && pathname.length > 1 ? decodeURI(pathname) : "");
  } catch { /* show it as written */ }
  return <button class={full ? "link" : "link site"} title={url} onClick={() => void api.openLink(url)}>{label}</button>;
}
