import { useEffect, useRef } from "preact/hooks";
import { paintStage, seating, SPRITES, type Label, type Rgb, type Seat } from "../../src/scene.ts";
import { seatOf } from "../../src/seat.ts";
import { MODERATOR } from "../../src/types.ts";
import type { DebateView } from "./view.ts";

const PIXEL = 4;
export type StageSize = "small" | "large" | "hidden";
/** Room above the small scene, so bubbles do not cover faces. */
const HEADROOM = 14;
const HEIGHT = { small: 11 * 2 * PIXEL + HEADROOM, large: 23 * 2 * PIXEL, hidden: 0 };
const css = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;

function fit(context: CanvasRenderingContext2D, text: string, max: number): string {
  if (context.measureText(text).width <= max) return text;
  const chars = [...text];
  while (chars.length && context.measureText(chars.join("") + "…").width > max) chars.pop();
  return chars.join("").trimEnd() + "…";
}

function drawLabel(context: CanvasRenderingContext2D, label: Label, width: number, large: boolean) {
  const x = (label.x + 0.5) * PIXEL;
  // Bubbles sit in the headroom; nameplates move down with the picture.
  const y = (label.row * 2 + 1) * PIXEL + (!large && label.row > 5 ? HEADROOM : 0);
  const first = typeof label.fg === "function" ? label.fg(0) : label.fg;
  if (label.text === "•") {
    context.fillStyle = css(first);
    context.fillRect(x - PIXEL / 2, y - PIXEL / 2, PIXEL, PIXEL);
    return;
  }
  const sign = large && label.row === 0;
  context.font = `${label.bold ? 650 : 500} ${sign ? 13 : 12}px "Instrument Sans"`;
  const text = label.before + fit(context, label.text, label.max * PIXEL - 8) + label.after;
  const size = context.measureText(text).width;
  const height = sign ? 24 : 18;
  const pad = label.bg ? 5 : 0;
  const left = Math.max(2 + pad, Math.min(width - size - pad - 2, x - size / 2));
  const top = sign ? 0 : Math.max(large ? 26 : 1, y - height / 2);
  if (label.bg) {
    context.fillStyle = css(label.bg);
    context.fillRect(Math.round(left - pad), Math.round(top), Math.round(size + pad * 2), height);
  }
  let at = left;
  for (const [i, char] of [...text].entries()) {
    context.fillStyle = css(typeof label.fg === "function" ? label.fg(i) : label.fg);
    context.fillText(char, at, top + height / 2 + 1);
    at += context.measureText(char).width;
  }
}

export function Stage({ view, size, pick }: { view: DebateView; size: StageSize; pick: (id: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (size === "hidden") return; // the last picture stays while the stage folds away
    const canvas = ref.current!;
    const context = canvas.getContext("2d")!;
    const small = document.createElement("canvas");
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const draw = () => {
      const width = canvas.parentElement!.clientWidth;
      if (document.hidden || !width) return;
      const columns = Math.ceil(width / PIXEL);
      const now = Date.now();
      const { show } = view;
      const seat = (row: DebateView["moderator"], i: number): Seat => seatOf(row, i, show, now);
      const step = view.phase.round ? `ROUND ${view.phase.round}` : view.phase.phase === "report" ? "THE VERDICT" : "OPENING VIEWS";
      const sign = view.outcome === "consensus" ? "CONSENSUS!" : step;
      const scene = paintStage(view.agents.map(seat), seat(view.moderator, 0), sign, columns, size === "small", still.matches ? 1000 : now, size === "large");

      const image = new ImageData(columns, scene.rows * 2);
      for (let i = 0; i < columns * scene.rows * 2; i++) image.data.set([...scene.get(i % columns, Math.floor(i / columns)), 255], i * 4);
      small.width = columns;
      small.height = scene.rows * 2;
      small.getContext("2d")!.putImageData(image, 0, 0);

      const ratio = devicePixelRatio;
      const height = scene.rows * 2 * PIXEL;
      const above = size === "small" ? HEADROOM : 0;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round((height + above) * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round((height + above) * ratio);
        canvas.style.height = `${height + above}px`;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.imageSmoothingEnabled = false;
      context.textBaseline = "middle";
      if (above) {
        // Plain backdrop between the two curtains, which are four pixels wide.
        context.fillStyle = "rgb(26 20 48)";
        context.fillRect(0, 0, width, above);
        for (const x of [0, columns - 4]) context.drawImage(small, x, 0, 4, above / PIXEL, x * PIXEL, 0, 4 * PIXEL, above);
      }
      context.drawImage(small, 0, above, columns * PIXEL, height);
      for (const label of scene.labels) drawLabel(context, label, width, size === "large");
    };
    draw();
    const timer = setInterval(draw, still.matches ? 1000 : 100);
    const resize = new ResizeObserver(draw);
    resize.observe(canvas.parentElement!);
    return () => (clearInterval(timer), resize.disconnect());
  }, [view, size]);
  // A shortcut for the mouse; the list of participants does the same for everyone.
  const click = (e: MouseEvent) => {
    const columns = Math.ceil(ref.current!.clientWidth / PIXEL);
    const { slot, centers } = seating(view.agents.length, columns);
    const seats = [...view.agents.map((a, i) => ({ id: a.id, x: centers[i]! })), { id: MODERATOR, x: Math.floor(columns / 2) }];
    const hit = seats.find(({ x }) => Math.abs(e.offsetX / PIXEL - x) < Math.min(slot / 2, 16));
    if (hit) pick(hit.id);
  };
  return <div class="stage" style={{ height: HEIGHT[size] }}><canvas ref={ref} aria-hidden="true" onClick={click} /></div>;
}

/** A character on its own, wearing its seat colour. */
export function Sprite({ kind, color }: { kind: Seat["kind"]; color: Rgb }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const { pixels, colors } = SPRITES[kind];
    const context = ref.current!.getContext("2d")!;
    context.clearRect(0, 0, 11, 11);
    pixels.forEach((line, y) => [...line].forEach((p, x) => {
      if (p === ".") return;
      const eye: Rgb = kind === "claude" ? [24, 20, 30] : [245, 243, 238];
      context.fillStyle = css(p === "E" ? eye : p === "K" ? color : p === "M" ? colors.O ?? colors.V! : colors[p]!);
      context.fillRect(x, y, 1, 1);
    }));
  }, [kind, color]);
  return <canvas class="sprite" ref={ref} width={11} height={11} aria-hidden="true" />;
}
