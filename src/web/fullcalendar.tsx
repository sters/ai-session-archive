/// <reference lib="dom" />
/** @jsx h */
import type { CalendarEvent } from "../calendar";
import { h } from "./h";

// The part of FullCalendar's global build that the calendar page uses; it is loaded from jsDelivr.
export type FcEvent = {
  title: string;
  extendedProps: CalendarEvent["extendedProps"] & { summary?: boolean; lines?: string[] };
};
export type FcInput = Record<string, unknown>;
type FcView = { type: string; currentStart: Date; currentEnd: Date };
type FcCalendar = { view: FcView; render(): void; refetchEvents(): void; updateSize(): void; destroy(): void };
declare const FullCalendar: { Calendar: new (el: HTMLElement, options: Record<string, unknown>) => FcCalendar };

const FULLCALENDAR_URL = "https://cdn.jsdelivr.net/npm/fullcalendar@6.1.21/index.global.min.js";

let loaded: Promise<void> | undefined;
// Loads the library the first time it is called; a failed load is tried again by the next call.
export async function loadFullCalendar(): Promise<typeof FullCalendar> {
  loaded ??= new Promise<void>((resolve, reject) => {
    const script = <script src={FULLCALENDAR_URL} />;
    script.addEventListener("load", () => resolve());
    script.addEventListener("error", () => {
      script.remove();
      loaded = undefined;
      reject(new Error(`Could not load ${FULLCALENDAR_URL}`));
    });
    document.head.append(script);
  });
  await loaded;
  return FullCalendar;
}
