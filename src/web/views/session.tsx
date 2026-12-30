/// <reference lib="dom" />
/** @jsx h */
import type { CalendarEvent } from "../../calendar";
import { local, type getSession } from "../../query";
import { detailOf } from "../detail";
import { getJSON, h, highlighter, type Child, type Highlighter } from "../h";
import { load, save } from "../storage";

type Found = ReturnType<typeof getSession>[number];

// Stored as 1 or 0.
const COLLAPSE_KEY = "collapse-tools";
let collapsed = load<number>(COLLAPSE_KEY, 1) !== 0;

const blockTime = new Intl.DateTimeFormat(undefined, {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// The link to a session, with the terms to highlight in it.
export const sessionHref = (id: string, terms: string[]) => `/?${new URLSearchParams({ s: id, q: terms.join(" ") })}`;

function collapseToggle(): HTMLElement {
  const onChange = (ev: Event) => {
    collapsed = (ev.currentTarget as HTMLInputElement).checked;
    save(COLLAPSE_KEY, collapsed ? 1 : 0);
    for (const d of document.querySelectorAll<HTMLDetailsElement>("details.tool")) {
      d.open = !collapsed || d.classList.contains("hit");
    }
  };
  return (
    <label class="collapse">
      <input type="checkbox" checked={collapsed} onChange={onChange} /> Collapse tool calls
    </label>
  );
}

function message(m: Found["messages"][number], marks: Highlighter) {
  if (m.role !== "tool") {
    return (
      <div class={`msg ${m.role}`}>
        <div class="meta">
          {local(m.ts)} {m.role}
        </div>
        <pre>{marks.highlight(m.text)}</pre>
      </div>
    );
  }
  const hit = marks.matches(m.text);
  return (
    <details class={`msg tool${hit ? " hit" : ""}`} open={!collapsed || hit}>
      <summary class="meta">
        {local(m.ts)} tool:{m.tool} <code>{m.text.slice(0, 120)}</code>
      </summary>
      <pre>{marks.highlight(m.text)}</pre>
    </details>
  );
}

function transcript({ session: s, messages, subagents }: Found, terms: string[], marks: Highlighter): Child {
  return [
    <h1>{s.title ?? s.description ?? s.id}</h1>,
    <div class="meta">
      {s.id} {s.parent_id && <a href={sessionHref(s.parent_id, terms)}>parent ({s.agent_type})</a>}
      <br />
      {s.cwd ?? "-"} {s.git_branch ?? "-"} {local(s.first_ts)} - {local(s.last_ts)}
      <br />
      {s.file_path}
    </div>,
    messages.some((m) => m.role === "tool") && collapseToggle(),
    messages.map((m) => message(m, marks)),
    subagents.length > 0 && [
      <h2>Subagents</h2>,
      subagents.map((a) => (
        <div class="row">
          <a href={sessionHref(a.id, terms)}>{a.description ?? a.id}</a> <span class="meta">{a.agent_type}</span>
        </div>
      )),
    ],
  ];
}

// The calendar's detail pane for the session's blocks; subagent sessions have no blocks of their own.
function sidebar(events: CalendarEvent[]): Child {
  if (events.length === 0) return null;
  const body = <div />;
  const show = (e: CalendarEvent) => {
    body.replaceChildren(detailOf(e, false));
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.id === e.id));
  };
  const buttons = events.map((e) => (
    <button type="button" data-id={e.id} onClick={() => show(e)}>
      {blockTime.format(e.start)}
    </button>
  ));
  show(events[0]!);
  return (
    <aside class="detail">
      {events.length > 1 && (
        <div class="block-picker" role="group" aria-label="Block">
          {buttons}
        </div>
      )}
      {body}
    </aside>
  );
}

export async function session(
  id: string,
  terms: string[],
  signal: AbortSignal,
): Promise<{ title: string; content: Child; aside?: Child }> {
  const path = `/api/sessions/${encodeURIComponent(id)}`;
  const [found, events] = await Promise.all([
    getJSON<Found[]>(path, signal),
    getJSON<CalendarEvent[]>(`${path}/events`, signal),
  ]);
  if (found.length === 0) return { title: id, content: <p>No session {id}.</p> };
  const marks = highlighter(terms);
  return {
    title: found[0]!.session.title ?? id,
    content: found.map((f) => transcript(f, terms, marks)),
    aside: sidebar(events),
  };
}
