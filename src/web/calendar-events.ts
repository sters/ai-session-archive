/// <reference lib="dom" />
import type { CalendarEvent } from "../calendar";
import { addDays, dayKey, parseDay } from "../date";
import { totals, type BlockOf } from "../totals";
import { hours, usd } from "./format";
import type { FcInput } from "./fullcalendar";
import { load, save } from "./storage";

// Which events the calendar page shows and how, shared by its FullCalendar views and its list.

const MIN_EVENT_MS = 5 * 60_000;

const KEYS = {
  mode: "calendar.mode",
  showSdk: "calendar.showSdk",
  showTitles: "calendar.showTitles",
  showTimes: "calendar.showTimes",
} as const;
const HIDDEN_KEY = "calendar.hiddenProjects";

// The choices made in the sidebar. They outlive the view, and `set` stores them in the browser.
const stored = {
  // "block" draws one event per block, "active" one per stretch of time Claude was running.
  mode: load<"block" | "active">(KEYS.mode, "block"),
  showSdk: load(KEYS.showSdk, true),
  showTitles: load(KEYS.showTitles, true),
  showTimes: load(KEYS.showTimes, true),
};
type Settings = typeof stored;
export const settings: Readonly<Settings> = stored;
export function set<K extends keyof Settings>(key: K, value: Settings[K]) {
  stored[key] = value;
  save(KEYS[key], value);
}

const hiddenProjects = new Set(load<string[]>(HIDDEN_KEY, []));
export const isHidden = (cwd: string) => hiddenProjects.has(cwd);
export function setHidden(cwd: string, hidden: boolean) {
  if (hidden) hiddenProjects.add(cwd);
  else hiddenProjects.delete(cwd);
  save(HIDDEN_KEY, [...hiddenProjects]);
}

export const isSdk = (e: CalendarEvent) => e.extendedProps.session.entrypoint === "sdk-cli";
export const isShown = (e: CalendarEvent) =>
  (settings.showSdk || !isSdk(e)) && !hiddenProjects.has(e.extendedProps.session.cwd);

export const projectLabel = (cwd: string) => (cwd ? cwd.split("/").filter(Boolean).slice(-2).join("/") : "(unknown)");

// FNV-1a with a final avalanche, so paths sharing a long prefix still land on distant hues.
function hue(s: string) {
  let x = 0x811c9dc5;
  for (const c of s) x = Math.imul(x ^ c.codePointAt(0)!, 0x01000193);
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) % 360;
}
export const colorOf = (cwd: string) => `hsl(${hue(cwd)} 55% 48%)`;

export const blockOf = (e: CalendarEvent): BlockOf => ({
  session: e.extendedProps.session.id,
  block: e.extendedProps.block,
});

// An event as drawn. In "active" mode a block has one for each of its spans.
export type DrawnEvent = CalendarEvent & { color: string; order: number; classNames?: string[] };

export function drawnEvents(events: CalendarEvent[]): DrawnEvent[] {
  return events.flatMap((e): DrawnEvent[] => {
    const drawn = { ...e, color: colorOf(e.extendedProps.session.cwd), order: 1 };
    if (settings.mode === "block") return [drawn];
    const { active } = e.extendedProps.block;
    if (active.length === 0) return [{ ...drawn, classNames: ["no-turns"] }];
    return active.map((iv, i) => ({
      ...drawn,
      id: `${e.id}~${i}`,
      start: iv.start,
      end: Math.max(iv.end, iv.start + MIN_EVENT_MS),
    }));
  });
}

// One line of totals, in parts, for each day that an event starts on.
export function dailyTotals(events: CalendarEvent[]): Map<string, string[]> {
  const startDays = new Set<string>();
  // A block that runs past midnight counts towards the active time of each day it touches.
  const blocks = new Map<string, BlockOf[]>();
  for (const e of events) {
    const { block } = e.extendedProps;
    const first = dayKey(new Date(block.start));
    const last = dayKey(new Date(block.active.at(-1)?.end ?? block.start));
    startDays.add(first);
    for (let day = first; day <= last; day = addDays(day, 1)) {
      const list = blocks.get(day);
      if (list) list.push(blockOf(e));
      else blocks.set(day, [blockOf(e)]);
    }
  }
  return new Map(
    [...startDays].map((day) => {
      const t = totals(blocks.get(day)!, parseDay(day).getTime(), parseDay(addDays(day, 1)).getTime());
      const parts = [`Active ${hours(t.activeMs)}`, usd(t.costUSD)];
      if (t.prs) parts.push(`PR ${t.prs}`);
      return [day, parts];
    }),
  );
}

export const dailySummaryEvents = (events: CalendarEvent[]): FcInput[] =>
  [...dailyTotals(events)].map(([day, lines]) => ({
    id: `summary-${day}`,
    title: lines.join(" · "),
    start: day,
    allDay: true,
    classNames: ["summary-event"],
    order: 0,
    extendedProps: { summary: true, lines },
  }));
