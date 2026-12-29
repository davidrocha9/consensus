import { emitKeypressEvents } from "node:readline";

export interface Key { name?: string; sequence?: string; ctrl?: boolean; meta?: boolean; shift?: boolean }

export interface Screen { draw(): void; close(): void }

/** Takes over the terminal with a redrawn full-screen view, leaving the user's scrollback untouched. */
export function openScreen(render: (columns: number, rows: number) => string[], onKey: (text: string | undefined, key: Key) => void): Screen {
  const { stdin, stdout } = process;
  let open = true;
  let shown: string[] = [];
  const draw = () => {
    if (!open) return;
    const lines = render(stdout.columns || 80, stdout.rows || 24);
    // Only changed rows are sent, as one synchronized update, so animation does not flicker.
    let out = "";
    for (let i = 0; i < Math.max(lines.length, shown.length); i++) {
      if (lines[i] !== shown[i]) out += `\x1b[${i + 1};1H${lines[i] ?? ""}\x1b[K`;
    }
    shown = lines;
    if (out) stdout.write(`\x1b[?2026h${out}\x1b[?2026l`);
  };
  const redraw = () => {
    shown = [];
    stdout.write("\x1b[2J");
    draw();
  };
  const listener = (text: string | undefined, key?: Key) => {
    onKey(text, key ?? {});
    draw();
  };
  emitKeypressEvents(stdin);
  stdin.setRawMode(true).resume().on("keypress", listener);
  stdout.on("resize", redraw);
  stdout.write("\x1b[?1049h\x1b[?25l\x1b[?2004h"); // alternate screen, hidden cursor, bracketed paste
  redraw();
  return {
    draw,
    close() {
      if (!open) return;
      open = false;
      stdin.off("keypress", listener).setRawMode(false).pause();
      stdout.off("resize", redraw).write("\x1b[?2004l\x1b[?25h\x1b[?1049l");
    },
  };
}
