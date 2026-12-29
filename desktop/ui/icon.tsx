import { h } from "preact";
import {
  Archive, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, CircleAlert, CircleCheck, CircleMinus, CircleStop, CircleX, Download, Ellipsis, FileText, Flag,
  FolderOpen, Globe, Layers, LoaderCircle, LogIn, MessageSquare, PanelLeft, Paperclip, Pause, Play, Plus, RefreshCw, RotateCw, Search,
  SlidersHorizontal, Square, SquarePen, Theater, Trash2, TriangleAlert, UserMinus, X,
} from "lucide";

const ICONS = {
  archive: Archive, chosen: Check, open: ChevronDown, back: ArrowLeft, next: ArrowRight, send: ArrowUp, alert: CircleAlert, yes: CircleCheck, none: CircleMinus, stopped: CircleStop,
  no: CircleX, install: Download, more: Ellipsis, file: FileText, finish: Flag, folder: FolderOpen, web: Globe, all: Layers, busy: LoaderCircle,
  signIn: LogIn, one: MessageSquare, sidebar: PanelLeft, attach: Paperclip, pause: Pause, play: Play, add: Plus, changed: RefreshCw,
  retry: RotateCw, search: Search, rules: SlidersHorizontal, stop: Square, compose: SquarePen, stage: Theater, remove: Trash2, warning: TriangleAlert,
  drop: UserMinus, close: X,
};
export type IconName = keyof typeof ICONS;

/** Decorative unless given a label, which is then read aloud and shown on hover. */
export function Icon({ name, label, size = 16 }: { name: IconName; label?: string; size?: number }) {
  return (
    <svg class={`icon icon-${name}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : "true"}>
      {label && <title>{label}</title>}
      {ICONS[name].map(([tag, attributes], i) => h(tag, { ...attributes, key: i }))}
    </svg>
  );
}
