#!/usr/bin/env bun
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Calendar } from "../src/calendar";
import { openDb } from "../src/db";
import { addDays, parseDay } from "../src/date";
import { getSession, isRole, listSessions, local, matchesRole, search, snippet } from "../src/query";
import {
  claudeGenerate,
  getSummary,
  listSummaries,
  lock,
  sections,
  searchSummaries,
  summarize,
  writeStats,
  isPeriod,
} from "../src/summary";
import { headerLines, hitLines, messageLines, subagentLines, type HitLines, type Shown } from "../src/show";
import { sync } from "../src/sync";
import { statsLine } from "../src/totals";
import { serve } from "../src/web/server";

const USAGE = `Usage: ai-session-archive <command> [options]

Commands:
  sync                     Import new lines from the Claude Code transcripts
  search <term...>         Messages of main sessions and summary sections containing every term,
                           newest first: up to --limit messages, 3 of them per session, and 10
                           summary sections. 'login|ログイン' matches either. A hit names the lines
                           of show <session-id> it is on
  sessions                 Main sessions, most recently active first, with their time span and prompts
  show <session-id>        Every message of a session, with its subagents listed
  show <period>/<start>    A stored summary, as named by search (day/2026-10-01); --project keeps
                           only that project's sections
  summarize                Write the summary of every ended day, week and month that has none or whose
                           input changed, by running \`claude -p\`
  summaries [term...]      Stored summaries containing every term, newest first
  web                      Serve search, session and calendar pages on http://localhost:<port>

Options:
  --project <path>         Only sessions that ran in <path> or below it, matched as whole path
                           segments of any cwd it was in (acme/widgets, /src/acme/widgets)
  --since <YYYY-MM-DD>     Only messages (search), sessions (sessions) or periods (summarize, summaries)
                           at or after this local date
  --period <day|week|month>  Only summaries of this period (summaries)
  --model <model>          Model for summarize (default: haiku)
  --jobs <n>               Summaries written at once by summarize (default: 4)
  --summarize              Also run summarize after sync (sync)
  --limit <n>              Maximum rows (default: search 30, sessions 50, summaries 10)
  --port <n>               Port for web (default: 7357)
  --gap <minutes>          Idle time that splits a session into calendar events (default: 30)
  --lines <from>-<to>      Only these lines of show's output, which is numbered (also <n>, <from>-);
                           lines left out by --project or --role keep their numbers
  --role <role,...>        Only messages of these roles: user, assistant, tool, or tool:<name> for one
                           tool (search, show); with --limit <n>, only the first n (show)
  --agents                 Also search subagent sessions (search)

Environment:
  AI_SESSION_ARCHIVE_DB    Database path (default: ~/.local/share/ai-session-archive/archive.sqlite)
  CLAUDE_CONFIG_DIR        Claude Code config dir holding projects/ (default: ~/.claude)`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    project: { type: "string" },
    since: { type: "string" },
    limit: { type: "string" },
    port: { type: "string" },
    gap: { type: "string" },
    lines: { type: "string" },
    period: { type: "string" },
    model: { type: "string" },
    summarize: { type: "boolean" },
    agents: { type: "boolean" },
    role: { type: "string" },
    jobs: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const [command, ...args] = positionals;
if (values.help || !command) {
  console.log(USAGE);
  process.exit(command || values.help ? 0 : 1);
}

const dbPath = process.env.AI_SESSION_ARCHIVE_DB ?? join(homedir(), ".local/share/ai-session-archive/archive.sqlite");
const projectsDir = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
const db = openDb(dbPath);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const roles = values.role?.split(",").map((r) => r.trim());
if (roles && !roles.every(isRole)) {
  fail("--role takes a comma-separated list of user, assistant, tool and tool:<name>");
}
const since = values.since ? new Date(`${values.since}T00:00:00`).toISOString() : undefined;
const filter = (defaultLimit: number) => ({
  project: values.project,
  since,
  limit: values.limit ? Number(values.limit) : defaultLimit,
  agents: values.agents,
  roles,
});

// The web server keeps the parsed sessions between requests.
const calendar = new Calendar(db, Number(values.gap ?? 30) * 60_000);
const model = values.model ?? "haiku";
const lockPath = `${dbPath}.summarize-lock.sqlite`;
// Resolves to the number of summaries written, or undefined when another process is summarizing.
const summarizeNow = async () => {
  const held = lock(lockPath);
  if (!held) {
    console.log(`summarize is already running (${lockPath} is locked); skipped`);
    return;
  }
  try {
    return await summarize(db, claudeGenerate(model, console.log), {
      model,
      since: values.since,
      jobs: Number(values.jobs ?? 4) || 4,
      log: (l) => console.log(`summarized ${l}`),
    });
  } finally {
    held.close();
  }
};

const printWritten = (n: number | undefined) => n !== undefined && console.log(`wrote ${n} summaries`);
const printNone = (what: string) =>
  console.log(
    `no ${what} found${values.project ? ` in ${values.project}; drop --project to search every project` : ""}`,
  );

const SEARCH_LIMIT = 30;
const SUMMARY_HITS = 10;
// How many of a session's hits `search` shows; the last of them is followed by how many more were found.
const PER_SESSION = 3;

// Messages and summary sections are limited apart, since a day's messages would otherwise crowd out every summary.
function printSearch(terms: string[]) {
  const f = filter(SEARCH_LIMIT);
  const searched = f.limit * 10;
  const messages = search(db, terms, { ...f, limit: searched });
  const bySession = Map.groupBy(messages, (h) => h.id);
  const newest = new Map([...bySession].map(([id, hits]) => [id, hits.slice(0, PER_SESSION)]));
  const candidates = messages.filter((h) => newest.get(h.id)!.includes(h));
  const kept = candidates.slice(0, f.limit);

  const lines = new Map<number, HitLines>();
  for (const id of new Set(kept.map((h) => h.id))) {
    for (const [message, l] of hitLines(getSession(db, id), kept, terms)) lines.set(message, l);
  }
  const messageHits = kept.map((h) => {
    const l = lines.get(h.message)!;
    const cwd = f.project ? "" : `  ${h.cwd ?? "-"}`;
    const who = h.role === "tool" ? `tool:${h.tool}` : h.role;
    const more = bySession.get(h.id)!.length - PER_SESSION;
    const isLast = newest.get(h.id)![PER_SESSION - 1] === h;
    const out = [
      `${local(h.ts)}  ${h.id} (lines ${l.from}-${l.to}, match at ${l.match})${cwd}`,
      `  ${who}: ${snippet(h.text, terms, h.role === "user")}`,
      ...(isLast && more > 0 ? [`  (+${more} more in this session)`] : []),
    ];
    return { at: h.ts ?? "", out: out.join("\n") };
  });

  const summaryLimit = Math.min(f.limit, SUMMARY_HITS);
  const summaryHits = searchSummaries(db, terms, { project: f.project, since: values.since, limit: summaryLimit }).map(
    (s) => ({
      // The end of the period's last day, which places the summary before the messages it covers.
      at: new Date(parseDay(addDays(s.lastDay, 1)).getTime() - 1).toISOString(),
      out: `${s.lastDay}        summary ${s.period}/${s.start} (lines ${s.from}-${s.to})\n${s.lines.replace(/^/gm, "  ")}`,
    }),
  );

  const hits = [...messageHits, ...summaryHits].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  for (const h of hits) console.log(h.out);
  if (hits.length === 0) printNone("matches");
  if (candidates.length > f.limit || messages.length === searched) {
    console.log("(older messages may be left out: add a term or raise --limit)");
  }
  if (summaryHits.length > 0 && summaryHits.length === summaryLimit) {
    console.log("(older summary sections may be left out: add a term)");
  }
}

function printSessions() {
  const listed = listSessions(db, filter(50));
  if (listed.length === 0) printNone("sessions");
  for (const s of listed) {
    const prompts = `${s.prompts} prompt${s.prompts === 1 ? "" : "s"}`;
    const title = s.title ?? (s.first_prompt ? snippet(s.first_prompt, [], true) : "");
    console.log(`${local(s.first_ts)} - ${local(s.last_ts)}  ${s.id}  ${prompts}  ${s.cwd ?? "-"}  ${title}`);
  }
}

// The lines of `show`. Those left out by --project or --role are undefined, so the rest keep their numbers.
type Lines = (string | undefined)[];

// The first and last line that --lines asks for, counted from 1.
function lineRange(): [number, number] {
  if (values.lines === undefined) return [1, Infinity];
  const m = values.lines.match(/^(\d+)(-(\d*))?$/);
  if (!m) fail("--lines must be <n>, <from>-<to> or <from>-");
  const from = Number(m[1]);
  if (!m[2]) return [from, from];
  return [from, m[3] ? Number(m[3]) : Infinity];
}

function summaryLines(text: string): Lines {
  const lines = text.split("\n");
  const out: Lines = lines.map(() => undefined);
  for (const [from, to] of sections(lines, values.project)) {
    for (let i = from; i < to; i++) out[i] = lines[i];
  }
  return out;
}

// A session's messages under --role. --limit keeps the first messages shown, a prompt sent again unchanged is left
// out, and the summary Claude Code writes when it compacts a conversation, which is stored as a user message, is
// replaced by where to read it. `before` is how many lines come before the messages.
function roleLines(messages: Shown["messages"], shownRoles: string[], before: number): Lines {
  const limit = values.limit ? Number(values.limit) : Infinity;
  const out: Lines = [];
  let count = 0;
  let previous: string | undefined;
  for (const m of messages) {
    const lines: Lines = messageLines(m);
    const repeated = m.role === "user" && m.text === previous;
    if (m.role === "user") previous = m.text;
    const shown = matchesRole(shownRoles, m) && !repeated;
    if (shown) count++;
    if (!shown || count > limit) {
      lines.fill(undefined);
    } else if (m.text.startsWith("This session is being continued from a previous conversation")) {
      const start = before + out.length;
      lines.fill(undefined, 1);
      lines[1] = `(summary of the earlier conversation, written when it was compacted: lines ${start + 2}-${start + lines.length - 1}, shown without --role)`;
    }
    out.push(...lines);
  }
  return out;
}

function sessionLines(found: Shown[]): Lines {
  let out: Lines = [];
  for (const s of found) {
    out.push(...headerLines(s));
    // Joined with concat, as a long session has more lines than a call takes arguments.
    out = roles
      ? out.concat(roleLines(s.messages, roles, out.length))
      : out.concat(s.messages.flatMap(messageLines), subagentLines(s));
  }
  return out;
}

// `id` is a session id, or a summary as `search` names it: day/2026-10-01.
function linesOf(id: string): Lines {
  const [, period, start] = id.match(/^(day|week|month)\/(\d{4}-\d{2}-\d{2})$/) ?? [];
  if (isPeriod(period)) return summaryLines(getSummary(db, period, start!) ?? fail(`no summary ${id}`));
  const found = id ? getSession(db, id) : [];
  if (found.length === 0) fail(`no session ${id}`);
  return sessionLines(found);
}

function printShow(id: string) {
  const [from, to] = lineRange();
  const lines = linesOf(id);
  let printed = 0;
  for (let i = from; i <= Math.min(to, lines.length); i++) {
    if (lines[i - 1] === undefined) continue;
    console.log(`${i}: ${lines[i - 1]}`);
    printed++;
  }
  if (printed < lines.length) console.log(`(${lines.length} lines)`);
}

function printSummaries(terms: string[]) {
  const { period } = values;
  if (period !== undefined && !isPeriod(period)) fail("--period must be day, week or month");
  const limit = values.limit ? Number(values.limit) : 10;
  const found = listSummaries(db, { period, since: values.since, terms, limit });
  if (found.length === 0) console.log("no summaries found");
  for (const s of found) {
    console.log(`# ${s.period} ${s.start}`);
    if (s.stats) console.log(statsLine(s.stats));
    console.log(`\n${s.text ?? "(not summarized yet)"}\n`);
  }
}

switch (command) {
  case "sync": {
    const r = await sync(db, projectsDir);
    writeStats(db, calendar.sessions());
    console.log(`synced ${r.files} files, ${r.messages} messages`);
    if (values.summarize) printWritten(await summarizeNow());
    break;
  }
  case "search":
    if (args.length === 0) fail("search needs at least one term");
    printSearch(args);
    break;
  case "sessions":
    printSessions();
    break;
  case "show":
    printShow(args[0] ?? "");
    break;
  case "summarize":
    printWritten(await summarizeNow());
    break;
  case "summaries":
    printSummaries(args);
    break;
  case "web":
    console.log(`listening on ${serve(db, Number(values.port ?? 7357), calendar).url}`);
    break;
  default:
    fail(`unknown command: ${command}\n\n${USAGE}`);
}
