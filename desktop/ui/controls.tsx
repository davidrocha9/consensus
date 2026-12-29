import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconName } from "./icon.tsx";

export interface Item<T> { value: T; label: string; note?: string; group?: string }

/** A button whose settings open beside it. The browser handles Escape, outside clicks and focus. */
export function Menu({ id, label, className, title, children }: { id: string; label: ComponentChildren; className?: string; title: string; children: ComponentChildren }) {
  const panel = useRef<HTMLDivElement>(null);
  // Editing can resize the button. The panel stays where it opened instead of following it around.
  const hold = (open: boolean) => {
    const { style, offsetLeft, offsetTop, offsetHeight } = panel.current!;
    if (!open) return void (style.cssText = "");
    const above = offsetTop < panel.current!.previousElementSibling!.getBoundingClientRect().top;
    style.cssText = `position-area: none; margin: 0; left: ${offsetLeft}px; ${above ? `bottom: ${innerHeight - offsetTop - offsetHeight}px` : `top: ${offsetTop}px`}`;
  };
  return (
    <>
      <button type="button" class={className} popovertarget={id} aria-haspopup="dialog" title={title}>{label}</button>
      <div ref={panel} id={id} popover="auto" class="pop panel" role="dialog" aria-label={title}
        onToggle={(e) => e.target === panel.current && hold(e.newState === "open")}
        onKeyDown={(e) => {
          // Return finishes editing here; it must not submit the form around the panel, which starts a debate.
          if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.isComposing) (e.preventDefault(), panel.current!.hidePopover());
        }}>{children}</div>
    </>
  );
}

/** One choice from a list: arrows, Home, End and typing the first letters all work. */
export function Picker<T>({ label, value, items, change, icon, className = "" }: { label: string; value: T; items: Item<T>[]; change: (value: T) => void; icon?: IconName; className?: string }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const chosen = items.find((i) => i.value === value);
  const options = () => [...list.current!.querySelectorAll<HTMLElement>("[role=option]")];
  const choose = (item: Item<T>) => {
    list.current!.hidePopover();
    button.current!.focus();
    if (item.value !== value) change(item.value);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Escape") return;
    e.stopPropagation(); // the pages have arrow keys of their own
    const all = options();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: Math.min(at + 1, all.length - 1), ArrowUp: Math.max(at - 1, 0), Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) all[to]!.focus();
    else if (e.key === "Tab") list.current!.hidePopover();
    else if (e.key === "Enter" || (e.key === " " && Date.now() - typed.current.at > 700)) {
      if (items[at]) choose(items[at]);
    } else if (e.key.length === 1) {
      const text = (Date.now() - typed.current.at > 700 ? "" : typed.current.text) + e.key.toLowerCase();
      typed.current = { text, at: Date.now() };
      const found = items.findIndex((i) => i.label.toLowerCase().startsWith(text));
      if (found >= 0) all[found]!.focus();
    } else return;
    if (e.key !== "Tab") e.preventDefault();
  };
  return (
    <>
      <button ref={button} type="button" class={`picker ${className}`} popovertarget={id} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${chosen?.label ?? ""}`}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          if (!open) button.current!.click();
        }}>
        {icon && <Icon name={icon} />}<span>{chosen?.label}</span><Icon name="open" size={14} />
      </button>
      <div ref={list} id={id} popover="auto" class="pop list" role="listbox" aria-label={label} onKeyDown={onKey}
        onToggle={(e) => {
          const shown = e.newState === "open";
          setOpen(shown);
          if (shown) (list.current!.querySelector<HTMLElement>("[aria-selected=true]") ?? options()[0])?.focus();
        }}>
        {items.map((item, i) => (
          <Fragment key={String(item.value)}>
            {item.group && item.group !== items[i - 1]?.group && <div class="group" role="presentation">{item.group}</div>}
            <div role="option" tabIndex={-1} aria-selected={item.value === value} onClick={() => choose(item)}
              onPointerMove={(e) => document.activeElement !== e.currentTarget && e.currentTarget.focus({ preventScroll: true })}>
              <span>{item.label}{item.note && <small>{item.note}</small>}</span>
              {item.value === value && <Icon name="chosen" />}
            </div>
          </Fragment>
        ))}
      </div>
    </>
  );
}

/** A few choices, all in sight. Real radio buttons underneath, so the keyboard works as usual. */
export function Choice<T extends string>({ label, value, items, change, look }: { label: string; value: T; items: Item<T>[]; change: (value: T) => void; look: "segments" | "pills" }) {
  const name = useId();
  return (
    <div class={look} role="radiogroup" aria-label={label}>
      {items.map((i) => (
        <label key={i.value} title={i.note}><input type="radio" name={name} checked={i.value === value} onChange={() => change(i.value)} />{i.label}</label>
      ))}
    </div>
  );
}

/** When the order changes, items marked with data-slide glide to their new places instead of jumping. */
export function useSlide(list: RefObject<HTMLElement | null>, order: string) {
  const before = useRef({ order, places: new Map<string, [number, number]>() });
  useLayoutEffect(() => {
    const places = new Map<string, [number, number]>();
    const moved = before.current.order !== order && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const item of list.current?.querySelectorAll<HTMLElement>("[data-slide]") ?? []) {
      const [x, y] = [item.offsetLeft, item.offsetTop];
      const old = before.current.places.get(item.dataset.slide!);
      places.set(item.dataset.slide!, [x, y]);
      if (moved && old && (old[0] !== x || old[1] !== y)) {
        item.animate([{ translate: `${old[0] - x}px ${old[1] - y}px` }, { translate: "0 0" }], { duration: 260, easing: "cubic-bezier(.2, .8, .2, 1)" });
      }
    }
    before.current = { order, places };
  });
}
