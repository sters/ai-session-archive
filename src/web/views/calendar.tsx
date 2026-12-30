/// <reference lib="dom" />
/** @jsx h */
import type { CalendarEvent } from "../../calendar";
import { totals } from "../../totals";
import {
  blockOf,
  colorOf,
  dailySummaryEvents,
  drawnEvents,
  isHidden,
  isSdk,
  isShown,
  projectLabel,
  set,
  setHidden,
  settings,
} from "../calendar-events";
import { eventList, fetchEvents } from "../calendar-list";
import { detailOf } from "../detail";
import { duration, hours, int, usd } from "../format";
import { loadFullCalendar, type FcEvent, type FcInput } from "../fullcalendar";
import { h, type Child, type View } from "../h";

const REFRESH_MS = 60_000;
const ACTIVE_HINT = "Total time Claude was running. Sessions running in parallel are each counted";
const MAX_VALUE_PX = 18;
const MIN_VALUE_PX = 10;
const TIME_FORMAT = { hour: "2-digit", minute: "2-digit", hour12: false };

function totalCards(events: CalendarEvent[], from: number, to: number): HTMLElement[] {
  const t = totals(events.map(blockOf), from, to);
  const card = (k: string, v: Child, title?: string) => (
    <div title={title}>
      <div class="k">{k}</div>
      {v}
    </div>
  );
  const value = (text: string, cls = "") => <div class={`v num ${cls}`}>{text}</div>;
  return [
    card("Active", value(hours(t.activeMs)), ACTIVE_HINT),
    card("Cost", value(usd(t.costUSD)), "API-price equivalent"),
    card("Sessions", value(int(t.sessions))),
    card("Prompts", value(int(t.prompts))),
    card("PRs", value(int(t.prs))),
    card("Changed lines", [value(`+${int(t.linesAdded)}`, "add"), value(`−${int(t.linesRemoved)}`, "del")]),
  ];
}

// Lowers the size of each value too wide for its card. All are measured before any is changed, so that the page is
// laid out once and not once per value and size.
function fitValues(root: HTMLElement) {
  const values = [...root.querySelectorAll<HTMLElement>(".v")];
  for (const el of values) el.style.fontSize = `${MAX_VALUE_PX}px`;
  const sizes = values.map((el) => Math.floor((MAX_VALUE_PX * el.clientWidth) / el.scrollWidth));
  values.forEach((el, i) => (el.style.fontSize = `${Math.max(MIN_VALUE_PX, sizes[i]!)}px`));
}

function eventTooltip(ev: FcEvent): string {
  const { session: s, block: b } = ev.extendedProps;
  return [
    ev.title,
    `${projectLabel(s.cwd)}${s.branch ? ` (${s.branch})` : ""}`,
    `Active ${duration(b.activeMs)}${b.activeEstimated ? " (estimated)" : ""} · ${usd(b.costUSD)} · ${b.prompts} prompts`,
  ].join("\n");
}

function toggle(key: "showSdk" | "showTitles" | "showTimes", onChange: () => void, label: Child) {
  const change = (ev: Event) => {
    set(key, (ev.currentTarget as HTMLInputElement).checked);
    onChange();
  };
  return (
    <label class="toggle">
      <input type="checkbox" checked={settings[key]} onChange={change} /> {label}
    </label>
  );
}

export const calendar: View = async (_params, signal) => {
  const FullCalendar = await loadFullCalendar();

  // What the server returned for the range FullCalendar shows, kept so that changing a filter only draws again.
  let fetched: { range: string; events: CalendarEvent[] } | undefined;
  // The range asked for last, whose events the sidebar describes; an earlier one can still be on its way.
  let wanted = "";
  let listOpen = false;

  const detailBody = <div />;
  const closeDetail = () => (detail.hidden = true);
  const openDetail = (ev: FcEvent) => {
    detailBody.replaceChildren(detailOf(ev));
    detail.hidden = false;
  };
  const detail = (
    <section id="detail" class="detail" hidden>
      <button class="close" type="button" aria-label="Close" onClick={closeDetail}>
        ×
      </button>
      {detailBody}
    </section>
  );

  const list = eventList({ signal, onSelect: openDetail, onScreenChange: () => listOpen && renderTotals() });
  const host = <div class="fc-host" />;
  // A click anywhere on the calendar closes the pane; a click on another session's event is handled by
  // eventClick, which switches the pane instead.
  const calendarPane = (
    <div
      class="calendar-main"
      onClick={(ev) => {
        if (!(ev.target as Element).closest(".fc-event:not(.summary-event), .list-row")) closeDetail();
      }}
    >
      {host}
      {list.element}
    </div>
  );

  const periodTitle = <h2>This period</h2>;
  const totalsEl = <div class="totals" />;
  const projectsEl = <ul class="projects" />;
  const sdkCount = <span class="count num" />;

  const applyLabels = () => {
    host.classList.toggle("hide-titles", !settings.showTitles);
    host.classList.toggle("hide-times", !settings.showTimes);
  };
  applyLabels();

  function setListOpen(open: boolean) {
    listOpen = open;
    calendarPane.classList.toggle("list-mode", open);
    periodTitle.textContent = open ? "On screen" : "This period";
    if (open) void list.open();
    else fc.updateSize();
    renderTotals();
  }

  // Applies a changed filter or mode.
  function redraw() {
    fc.refetchEvents();
    if (listOpen) list.draw();
  }

  // Loads what was synced meanwhile. A page left in the background does so once it is looked at again.
  function refresh() {
    if (document.hidden) return;
    fetched = undefined;
    fc.refetchEvents();
    if (listOpen) void list.refresh();
  }

  const modeButton = (mode: typeof settings.mode, label: string) => (
    <button
      type="button"
      data-mode={mode}
      aria-pressed={String(settings.mode === mode)}
      onClick={() => {
        set("mode", mode);
        for (const b of modeButtons) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
        redraw();
      }}
    >
      {label}
    </button>
  );
  const modeButtons = [modeButton("block", "Blocks"), modeButton("active", "Active spans")];

  function projectRow(cwd: string, count: number) {
    const onChange = (ev: Event) => {
      setHidden(cwd, !(ev.currentTarget as HTMLInputElement).checked);
      redraw();
    };
    return (
      <li title={cwd}>
        <label>
          <input type="checkbox" checked={!isHidden(cwd)} onChange={onChange} />
          <span class="swatch" style={`background: ${colorOf(cwd)}`} />
          <span class="name">{projectLabel(cwd)}</span>
          <span class="count num">{count}</span>
        </label>
      </li>
    );
  }

  function renderProjects(events: CalendarEvent[]) {
    const counts = new Map<string, number>();
    let sdk = 0;
    for (const e of events) {
      if (isSdk(e)) sdk++;
      if (isSdk(e) && !settings.showSdk) continue;
      const { cwd } = e.extendedProps.session;
      counts.set(cwd, (counts.get(cwd) ?? 0) + 1);
    }
    const byCount = [...counts].sort((a, b) => b[1] - a[1]);
    projectsEl.replaceChildren(...byCount.map(([cwd, n]) => projectRow(cwd, n)));
    sdkCount.textContent = String(sdk);
  }

  // Totals of the period FullCalendar shows, or of the rows on screen in the list.
  function renderTotals() {
    if (listOpen) {
      const rows = list.eventsOnScreen();
      const from = Math.min(...rows.map((e) => e.start));
      const to = Math.max(...rows.map((e) => e.end));
      // In "active" mode a block has a row per span; count the block once.
      const blocks = new Map(rows.map((e) => [e.extendedProps.block, e]));
      totalsEl.replaceChildren(...totalCards([...blocks.values()], from, to));
    } else {
      const { currentStart, currentEnd } = fc.view;
      const shown = (fetched?.events ?? []).filter(isShown);
      totalsEl.replaceChildren(...totalCards(shown, currentStart.getTime(), currentEnd.getTime()));
    }
    fitValues(totalsEl);
  }

  async function eventsFor({ start, end }: { start: Date; end: Date }): Promise<FcInput[]> {
    const range = `${start.getTime()}-${end.getTime()}`;
    wanted = range;
    const events = fetched?.range === range ? fetched.events : await fetchEvents(start, end, signal);
    if (wanted === range) {
      fetched = { range, events };
      renderProjects(events);
      renderTotals();
    }
    const shown = events.filter(isShown);
    return [...dailySummaryEvents(shown), ...drawnEvents(shown)];
  }

  const fc = new FullCalendar.Calendar(host, {
    initialView: "timeGridWeek",
    headerToolbar: {
      left: "prev,next today",
      center: "title",
      right: "list,timeGridDay,timeGridWeek,dayGridMonth",
    },
    customButtons: {
      list: { text: "list", click: () => setListOpen(true) },
    },
    height: "100%",
    firstDay: 1,
    nowIndicator: true,
    allDayText: "Daily",
    scrollTime: "08:00:00",
    slotDuration: "00:30:00",
    slotEventOverlap: false,
    dayMaxEvents: 6,
    eventOrder: "order,start,-duration",
    // Switching views or dates within the fetched range does not refetch, so the totals follow the view here.
    datesSet: () => renderTotals(),
    eventTimeFormat: TIME_FORMAT,
    slotLabelFormat: TIME_FORMAT,
    events: eventsFor,
    eventContent: ({ event }: { event: FcEvent }) => {
      const { summary, lines = [] } = event.extendedProps;
      return summary ? { domNodes: lines.map((l) => <div>{l}</div>) } : true;
    },
    eventDidMount: ({ event, el }: { event: FcEvent; el: HTMLElement }) => {
      el.title = event.extendedProps.summary ? ACTIVE_HINT : eventTooltip(event);
    },
    eventClick: ({ event }: { event: FcEvent }) => {
      if (!event.extendedProps.summary) openDetail(event);
    },
  });

  return {
    title: "ai-session-archive calendar",
    body: (
      <div class="calendar-view">
        <aside>
          <div class="seg" role="group" aria-label="Display unit">
            {modeButtons}
          </div>
          {toggle("showSdk", redraw, ["Show SDK runs ", sdkCount])}
          {toggle("showTitles", applyLabels, "Show titles")}
          {toggle("showTimes", applyLabels, "Show times")}
          {periodTitle}
          {totalsEl}
          <h2>Projects</h2>
          {projectsEl}
        </aside>
        {calendarPane}
        {detail}
      </div>
    ),
    mounted: () => {
      fc.render();
      const timer = setInterval(refresh, REFRESH_MS);
      document.addEventListener("visibilitychange", refresh, { signal });
      // Picking a calendar view leaves the list, even when FullCalendar is already on that view.
      host.addEventListener(
        "click",
        (ev) => {
          const view = ".fc-timeGridDay-button, .fc-timeGridWeek-button, .fc-dayGridMonth-button";
          if (listOpen && (ev.target as Element).closest(view)) setListOpen(false);
        },
        { signal },
      );
      window.addEventListener("resize", () => fitValues(totalsEl), { signal });
      document.addEventListener("keydown", (ev) => ev.key === "Escape" && closeDetail(), { signal });
      signal.addEventListener("abort", () => {
        clearInterval(timer);
        fc.destroy();
      });
    },
  };
};
