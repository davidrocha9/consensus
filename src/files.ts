import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { ContextFile } from "./types.ts";

export const MAX_FILES = 20;
/** Every agent rereads the files each turn, so this keeps a debate inside the smallest model's context. */
export const MAX_CHARACTERS = 300_000;
const MAX_BYTES = 30 * 1024 * 1024;

async function pdfText(data: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(data), { mergePages: false });
  if (!text.some((page) => page.trim())) throw new Error("it has no selectable text; it may be a scan");
  return text.map((page, i) => `[Page ${i + 1}]\n${page.trim()}`).join("\n\n");
}

async function wordText(buffer: Buffer): Promise<string> {
  const { default: mammoth } = await import("mammoth");
  return (await mammoth.extractRawText({ buffer })).value;
}

/** Any text format works, whatever its extension. Everything else is refused rather than sent as noise. */
function plainText(data: Uint8Array): string {
  const utf16 = data[0] === 0xff && data[1] === 0xfe ? "utf-16le" : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : undefined;
  const unsupported = "this type is not supported; use text, code, CSV, PDF or Word (.docx)";
  if (!utf16 && data.includes(0)) throw new Error(unsupported);
  try {
    return new TextDecoder(utf16 ?? "utf-8", { fatal: true }).decode(data);
  } catch {
    // Older spreadsheets and editors export Windows-1252. Its text has no control characters, unlike binary data.
    const text = new TextDecoder("windows-1252").decode(data);
    if (/[\x01-\x08\x0e-\x1f\x7f-\x9f]/.test(text)) throw new Error(unsupported);
    return text;
  }
}

export async function readContextFile(path: string): Promise<ContextFile> {
  const name = basename(path);
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Error("it is not a file");
    if (info.size > MAX_BYTES) throw new Error("it is larger than 30 MB");
    const data = await readFile(path);
    const type = extname(path).toLowerCase();
    const raw = type === ".pdf" ? await pdfText(new Uint8Array(data)) : type === ".docx" ? await wordText(data) : plainText(data);
    const text = raw.replace(/\r\n?/g, "\n").trim();
    if (!text) throw new Error("it has no text");
    return { name, text };
  } catch (e) {
    const { code, message } = e as NodeJS.ErrnoException;
    throw new Error(`Could not read ${name}: ${code === "ENOENT" ? "file not found" : code === "EACCES" || code === "EPERM" ? "permission denied" : message}`);
  }
}

/** Refuses to go over the limits instead of silently cutting a file short. */
export function addContextFile(files: ContextFile[], file: ContextFile): ContextFile[] {
  if (files.length >= MAX_FILES) throw new Error(`Could not add ${file.name}: ${MAX_FILES} files is the maximum`);
  const used = files.reduce((n, f) => n + f.text.length, 0);
  if (used + file.text.length > MAX_CHARACTERS) {
    const n = (value: number) => value.toLocaleString("en");
    throw new Error(`Could not add ${file.name}: it has ${n(file.text.length)} characters and only ${n(MAX_CHARACTERS - used)} of ${n(MAX_CHARACTERS)} are left`);
  }
  // Agents cite files by name, so two files called notes.md must stay distinguishable.
  let name = file.name;
  const extension = extname(name);
  for (let i = 2; files.some((f) => f.name === name); i++) name = `${basename(file.name, extension)} (${i})${extension}`;
  return [...files, { ...file, name }];
}

export async function readContextFiles(paths: string[]): Promise<ContextFile[]> {
  let files: ContextFile[] = [];
  for (const path of paths) files = addContextFile(files, await readContextFile(path));
  return files;
}
