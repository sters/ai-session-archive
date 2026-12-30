// Local calendar dates as YYYY-MM-DD strings, which compare in date order. The web pages bundle this file, so it
// must not import anything that needs Bun.

const pad = (n: number) => String(n).padStart(2, "0");

export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hourMinute = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Midnight at the start of the day.
export function parseDay(day: string): Date {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
