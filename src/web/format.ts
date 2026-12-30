export const usd = (v: number | undefined) => `$${(v ?? 0).toFixed(2)}`;
export const int = (v: number | undefined) => (v ?? 0).toLocaleString("en-US");
export const hours = (ms: number) => `${(ms / 3_600_000).toFixed(1)}h`;

export function duration(ms: number) {
  if (!ms) return "0m";
  const m = Math.round(ms / 60_000);
  if (m < 1) return `${Math.round(ms / 1000)}s`;
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export function compact(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

export const timeOfDay = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
