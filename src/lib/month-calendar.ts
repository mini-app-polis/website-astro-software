// What the booking and availability pop-ups draw: the time zones to pick from,
// and booking's month calendar, with the open days as buttons, the chosen one
// marked, and the months that have any to step through.

import { monthLabel, monthOf, monthWeeks, shiftMonth, timeZoneChoices, type ZoneOption } from "./booking";

const DAY =
  "rounded-lg border border-white/15 py-2 font-mono text-xs text-slate-100 transition-colors hover:border-accent hover:text-accent";
const DAY_CHOSEN = "rounded-lg border border-accent bg-accent py-2 font-mono text-xs font-semibold text-black";
const NAV =
  "rounded-full px-2 font-mono text-sm text-slate-400 transition-colors hover:text-accent disabled:opacity-30 disabled:hover:text-slate-400";
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/** Make a ``tag`` element with the given classes and text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** Fill ``select`` with the time zones, ``chosen`` first and selected. */
export function fillTimeZones(select: HTMLSelectElement, chosen: string): void {
  const group = (label: string, zones: ZoneOption[]) => {
    const node = document.createElement("optgroup");
    node.label = label;
    node.append(...zones.map((z) => new Option(z.label, z.value)));
    return node;
  };
  const { common, others } = timeZoneChoices(chosen);
  select.replaceChildren(group("Common", common));
  if (others.length) select.append(group("All others, by city", others));
  select.value = chosen;
}

/** The calendar of ``month``. ``days`` are the open days, in order, at least one. */
export function monthCalendar(input: {
  days: { key: string; label: string }[];
  chosen: string;
  month: string;
  onDay: (key: string) => void;
  onMonth: (month: string) => void;
}): HTMLElement {
  const { days, chosen, month, onDay, onMonth } = input;
  const labels = new Map(days.map((d) => [d.key, d.label]));

  const step = (text: string, label: string, by: number, disabled: boolean) => {
    const button = el("button", NAV, text);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.disabled = disabled;
    button.addEventListener("click", () => onMonth(shiftMonth(month, by)));
    return button;
  };
  const head = el("div", "mb-3 flex items-center justify-between");
  head.append(
    step("‹", "Previous month", -1, month <= monthOf(days[0].key)),
    el("p", "text-sm font-medium text-slate-100", monthLabel(month)),
    step("›", "Next month", 1, month >= monthOf(days[days.length - 1].key)),
  );

  const grid = el("div", "grid grid-cols-7 gap-1 text-center");
  for (const w of WEEKDAYS) {
    grid.append(el("p", "pb-1 font-mono text-[10px] uppercase tracking-widest text-slate-500", w));
  }
  for (const key of monthWeeks(month).flat()) {
    if (!key) {
      grid.append(el("span"));
      continue;
    }
    const n = String(Number(key.slice(8)));
    const label = labels.get(key);
    if (!label) {
      grid.append(el("span", "py-2 font-mono text-xs text-slate-600", n));
      continue;
    }
    const button = el("button", key === chosen ? DAY_CHOSEN : DAY, n);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(key === chosen));
    button.addEventListener("click", () => onDay(key));
    grid.append(button);
  }

  const calendar = el("div");
  calendar.append(head, grid);
  return calendar;
}
