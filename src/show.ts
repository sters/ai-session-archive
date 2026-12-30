import { getSession, local, matchIndex, type Hit } from "./query";
import { TOOL_INPUT_LIMIT } from "./sync";

// The lines `show` prints for a session. `search` counts them to name the lines a hit is on, so both take them
// from here. Kept out of query.ts, which the web pages bundle, because sync.ts needs Bun.
export type Shown = ReturnType<typeof getSession>[number];

export const headerLines = ({ session: s }: Shown): string[] => [
  `# ${s.title ?? s.description ?? s.id}`,
  `id: ${s.id}${s.parent_id ? `  parent: ${s.parent_id}  agent: ${s.agent_type}` : ""}`,
  `cwd: ${s.cwd ?? "-"}  branch at start: ${s.git_branch ?? "-"}  ${local(s.first_ts)} - ${local(s.last_ts)}`,
  `transcript: ${s.file_path}`,
  "",
];

export function messageLines(m: Shown["messages"][number]): string[] {
  const who = m.role === "tool" ? `[tool:${m.tool}]` : `[${m.role}]`;
  const text = m.role === "tool" && m.text.length >= TOOL_INPUT_LIMIT ? `${m.text}…` : m.text;
  return [`${local(m.ts)} ${who}`, ...text.split("\n"), ""];
}

export const subagentLines = ({ subagents }: Shown): string[] =>
  subagents.map((a) => `subagent ${a.id} (${a.agent_type}): ${a.description ?? ""}`);

// The lines of `show <session-id>` that hold a hit's message, and the line its first term is on, counted from 1.
export type HitLines = { from: number; to: number; match: number };

// Keyed by message row id. `found` is what `show` prints: every session stored under one id.
export function hitLines(found: Shown[], hits: Hit[], terms: string[]): Map<number, HitLines> {
  const wanted = new Set(hits.map((h) => h.message));
  const out = new Map<number, HitLines>();
  let printed = 0;
  for (const f of found) {
    printed += headerLines(f).length;
    for (const m of f.messages) {
      const from = printed + 1;
      const lines = messageLines(m).length;
      printed += lines;
      if (!wanted.has(m.message)) continue;
      const before = m.text.slice(0, matchIndex(m.text, terms)).split("\n").length;
      out.set(m.message, { from, to: from + lines - 2, match: from + before });
    }
    printed += subagentLines(f).length;
  }
  return out;
}
