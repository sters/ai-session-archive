import { expect, test } from "bun:test";
import type { CalendarEvent } from "../calendar";
import { dailyTotals, drawnEvents, set } from "./calendar-events";

const t = (v: string) => Date.parse(v);

function event(id: string, start: string, end: string, active: [string, string][]): CalendarEvent {
  const block = {
    start: t(start),
    end: t(end),
    prompts: 1,
    messages: 2,
    activeMs: 0,
    active: active.map(([a, b]) => ({ start: t(a), end: t(b) })),
    costUSD: 1,
    linesAdded: 0,
    linesRemoved: 0,
    files: [],
    prs: [],
    errors: 0,
  };
  const session = { id, cwd: "/src/acme/widgets", entrypoint: "cli" } as CalendarEvent["extendedProps"]["session"];
  return { id: `${id}#0`, title: id, start: block.start, end: block.end, extendedProps: { session, block } };
}

const overnight = event("overnight", "2026-10-01T23:00:00Z", "2026-10-02T02:00:00Z", [
  ["2026-10-01T23:00:00Z", "2026-10-01T23:30:00Z"],
  ["2026-10-01T23:45:00Z", "2026-10-02T02:00:00Z"],
]);
const morning = event("morning", "2026-10-02T09:00:00Z", "2026-10-02T09:01:00Z", [
  ["2026-10-02T09:00:00Z", "2026-10-02T09:01:00Z"],
]);

test("dailyTotals splits active time at midnight and lists the days that an event starts on", () => {
  expect(dailyTotals([overnight, morning])).toEqual(
    new Map([
      ["2026-10-01", ["Active 0.8h", "$1.00"]],
      ["2026-10-02", ["Active 2.0h", "$1.00"]],
    ]),
  );
  expect([...dailyTotals([overnight]).keys()]).toEqual(["2026-10-01"]);
});

test("drawnEvents gives one event per block, or per span in active mode", () => {
  expect(drawnEvents([overnight, morning]).map((e) => e.id)).toEqual(["overnight#0", "morning#0"]);
  set("mode", "active");
  try {
    const drawn = drawnEvents([overnight, morning, event("idle", "2026-10-03T09:00:00Z", "2026-10-03T09:01:00Z", [])]);
    expect(drawn.map((e) => e.id)).toEqual(["overnight#0~0", "overnight#0~1", "morning#0~0", "idle#0"]);
    // A span shorter than five minutes is drawn as five.
    expect(drawn[2]!.end - drawn[2]!.start).toBe(5 * 60_000);
    expect(drawn[3]!.classNames).toEqual(["no-turns"]);
  } finally {
    set("mode", "block");
  }
});
