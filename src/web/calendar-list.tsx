/// <reference lib="dom" />
/** @jsx h */
import type { CalendarEvent } from "../calendar";
import { addDays, dayKey, parseDay } from "../date";
import { dailyTotals, drawnEvents, isShown, type DrawnEvent } from "./calendar-events";
import { timeOfDay } from "./format";
import { getJSON, h } from "./h";

const CHUNK_DAYS = 7;
const DAY_MS = 86_400_000;
const dayTitle = new Intl.DateTimeFormat("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });

type Options = {
  signal: AbortSignal;
  onSelect: (event: DrawnEvent) => void;
  // Called when other rows have come into view.
  onScreenChange: () => void;
};

export const fetchEvents = (start: Date, end: Date, signal: AbortSignal) =>
  getJSON<CalendarEvent[]>(
    `/api/events?${new URLSearchParams({ start: start.toISOString(), end: end.toISOString() })}`,
    signal,
  );

// The calendar page's list, newest first. It is drawn here rather than by FullCalendar, whose list covers one fixed
// range: this one starts at today and loads CHUNK_DAYS older days whenever its end scrolls into view.
export function eventList({ signal, onSelect, onScreenChange }: Options) {
  const events = new Map<string, CalendarEvent>();
  // The drawn days, each with the element holding its rows.
  const days = new Map<string, HTMLElement>();
  const drawnOf = new WeakMap<Element, DrawnEvent>();
  const onScreen = new Set<Element>();
  // Events from this day on are loaded; undefined until the list is first opened.
  let loadedFrom: string | undefined;
  let earliest: number | null = null;
  let loading = false;

  const body = <div />;
  const end = <div class="list-end" />;
  const element = (
    <div class="event-list">
      {body}
      {end}
    </div>
  );

  const rowObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) onScreen.add(e.target);
        else onScreen.delete(e.target);
      }
      onScreenChange();
    },
    { root: element },
  );
  const endObserver = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void loadOlder(), {
    root: element,
    rootMargin: "400px",
  });
  signal.addEventListener("abort", () => {
    rowObserver.disconnect();
    endObserver.disconnect();
  });

  const reachedEarliest = () =>
    earliest === null || (loadedFrom !== undefined && parseDay(loadedFrom).getTime() <= earliest);

  const showError = (e: unknown) => {
    if (!signal.aborted) end.textContent = `Could not load sessions: ${String(e)}`;
  };

  async function load(from: Date, to: Date) {
    for (const e of await fetchEvents(from, to, signal)) events.set(e.id, e);
  }

  async function loadOlder() {
    if (loading || !loadedFrom || reachedEarliest()) return;
    loading = true;
    end.textContent = "Loading…";
    try {
      const from = addDays(loadedFrom, -CHUNK_DAYS);
      const to = loadedFrom;
      await load(parseDay(from), parseDay(to));
      loadedFrom = from;
      // Later days hold no event of this chunk: one that runs into them was loaded with them.
      draw(to);
    } catch (e) {
      showError(e);
      return;
    } finally {
      loading = false;
    }
    // Keep loading while the end is still in view.
    endObserver.unobserve(end);
    endObserver.observe(end);
  }

  function row(event: DrawnEvent) {
    const el = (
      <div class="list-row" onClick={() => onSelect(event)}>
        <span class="time num">{`${timeOfDay.format(event.start)} – ${timeOfDay.format(event.end)}`}</span>
        <span class="swatch" style={`background: ${event.color}`} />
        <span class="title">{event.title || "(untitled)"}</span>
      </div>
    );
    drawnOf.set(el, event);
    rowObserver.observe(el);
    return el;
  }

  // Draws the days before `before`, or every day, leaving the others as they are.
  function draw(before?: string) {
    for (const [day, el] of days) {
      if (before !== undefined && day >= before) continue;
      for (const r of el.querySelectorAll(".list-row")) {
        rowObserver.unobserve(r);
        onScreen.delete(r);
      }
      el.remove();
      days.delete(day);
    }
    const until = before === undefined ? Infinity : parseDay(before).getTime();
    const shown = [...events.values()].filter((e) => e.start < until && isShown(e));
    // In "active" mode a block's later spans can start after it does, on a day already drawn.
    const drawn = drawnEvents(shown).filter((e) => e.start < until);
    drawn.sort((a, b) => b.start - a.start);
    const totals = dailyTotals(shown);
    for (const [day, rows] of Map.groupBy(drawn, (e) => dayKey(new Date(e.start)))) {
      const el = (
        <section>
          <div class="list-day">
            <span>{dayTitle.format(parseDay(day))}</span>
            <span class="muted">{(totals.get(day) ?? []).join(" · ")}</span>
          </div>
          {rows.map(row)}
        </section>
      );
      days.set(day, el);
      body.append(el);
    }
    end.textContent = reachedEarliest() ? "No older sessions" : "";
  }

  return {
    element,
    draw: () => draw(),
    // Loads the events that may have changed since the list was drawn.
    async refresh() {
      try {
        await load(new Date(Date.now() - DAY_MS), new Date(Date.now() + DAY_MS));
        draw();
      } catch (e) {
        showError(e);
      }
    },
    async open() {
      if (loadedFrom) {
        // The filters may have changed while the list was closed.
        draw();
        return;
      }
      try {
        earliest = (await getJSON<{ start: number | null }>("/api/events/earliest", signal)).start;
        loadedFrom = addDays(dayKey(new Date()), 1);
        endObserver.observe(end);
      } catch (e) {
        showError(e);
      }
    },
    eventsOnScreen: () => [...onScreen].map((r) => drawnOf.get(r)!),
  };
}
