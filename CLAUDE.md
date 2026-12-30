# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Full-text search over Claude Code session transcripts, and a calendar of the time spent in them. `sync` reads
`~/.claude/projects/**/*.jsonl` (never writes to them) into a SQLite FTS5 index plus per-line metadata; `search`,
`sessions` and `show` query it, and `web` serves search, session and calendar pages. The repository is also a Claude Code plugin
marketplace whose `session-archive` skill runs the `ai-session-archive`
installed by `mise use -g github:sters/ai-session-archive`, and offers
`mise exec`, `bunx` or a release download where it is missing.

## Commands

```bash
mise install                         # Bun version from .tool-versions
bun install
bun check                            # type check
bun lint
bun fmt
bun test
bin/ai-session-archive.ts --help
```

## Architecture

- `bin/ai-session-archive.ts` — CLI: argument parsing and output formatting only.
- `src/sync.ts` — reads each transcript from `sessions.imported_bytes` up to the last complete line. A file that got
  shorter is re-imported from the start. Keeps user text, assistant text and tool calls (input truncated); drops tool
  results, thinking and `isMeta` lines. `userText` reduces a user line to what the user typed, and `openDb` applies it
  once (`PRAGMA user_version` 1) to messages stored before it, since sessions whose transcript is gone cannot be
  imported again. Transcript lines are untrusted input: every field is type-checked before use.
  `strip` also stores each metadata-bearing line in `records`, with text, tool input and tool output removed. Bump
  `IMPORT_VERSION` when what is stored changes; sessions below it are imported again while their transcript exists.
- `src/date.ts` — local dates as `YYYY-MM-DD` strings, used by the CLI, the summaries and the web pages.
- `src/db.ts` — schema. `messages_fts` is an external-content FTS5 table with the trigram tokenizer, kept in sync by
  triggers, so Japanese matches by substring.
- `src/query.ts` — message search with `LIKE` on the FTS table (served by the trigram index for terms of three or more
  characters), session listing, and session detail. A term's `|` alternatives are looked up one `LIKE` each; synonyms
  are left to the caller (the skill asks Claude for them), so there is no dictionary or embedding here. The web pages
  bundle this file, so it must not import anything that needs Bun. `search` reads the FTS table, and `inProject` the
  records, in `IN (SELECT …)` subqueries that run once; written as a join or a correlated condition, SQLite repeats
  them per message, which takes minutes on a large archive.
- `src/show.ts` — the lines `show` prints for a session, and `hitLines`, which `search` uses to name the lines of a hit.
- `src/calendar.ts` — splits sessions into calendar blocks from `records` (active turns, tokens, cost split, changed
  lines, PRs), falling back to `messages` for sessions archived before `records` existed. Parsed sessions are cached in
  memory and re-parsed when their `imported_bytes` change. `sessionsOf` parses only one id's sessions, which is what
  keeps the session page from waiting for the whole archive.
- `src/summary.ts` — `summarize`, `summaries`, and the summary sections that `search` lists among its message hits. Writes day summaries from `messages` and the PRs in `records`, and week and month summaries
  from the day summaries, into `summaries` by running `claude -p` with hooks off. A day's sessions are written to a
  temp directory (`index.md` and `sessions/<id>.md`) that the model reads with Read, Grep and Glob under `--restricted`,
  which confines them to that directory and ignores user settings; weeks and months get their input on stdin and no tools. A month is built from days,
  not weeks, because a week can straddle two months and a summary cannot be cut at a date. Days are written in
  parallel up to `--jobs`, then weeks and months together. Only ended periods are
  summarized, and one is written again when the fingerprint of its input (`source`) changes. Day boundaries come from
  SQLite's `date(ts, 'localtime')`, which follows the system time zone even under `bun test` (where JavaScript runs in
  UTC), so test fixtures keep their times near noon UTC.
- `src/totals.ts` — totals over calendar blocks for a time range (sessions, prompts, active time, cost, changed lines,
  PRs). The calendar page and `writeStats` in `summary.ts`, which `sync` runs to rewrite `period_stats`, both use it,
  so the stored figures match the page. It is bundled for the browser, so it imports types only.
- `src/web/` — `web` command, which only reads the database. `server.ts` serves JSON from `query.ts`,
  `calendar.ts` and `summary.ts`, and one single-page app: `/`, `/summaries` and `/calendar` all return
  `index.html`, a Bun HTML import that bundles `main.tsx` at runtime and holds the CSS for every view. `main.tsx`
  routes by path to a view in `views/`, intercepts same-origin links and form submits with the History API, and
  restores each history entry's scroll. A view is a `View` from `h.tsx`: it fetches with the `AbortSignal` it is
  given, which aborts when the app leaves the view, so that is also where a view stops its timers and listeners.
  `views/calendar.tsx` wires FullCalendar (`fullcalendar.tsx`) to the sidebar; `calendar-list.tsx` is its endless list,
  `calendar-events.ts` the filters and the conversion of blocks to drawn events, and `detail.tsx` the pane that
  `views/session.tsx` shows too. A filter change redraws the events already fetched; only a new range and the
  once-a-minute refresh ask the server.
  Views build DOM nodes with `h()` (`h.tsx`; `onX` function props become listeners), so there is no React.
  `views/summaries.tsx` renders summary Markdown to DOM nodes, never `innerHTML`, since the text comes from
  transcripts. The one client library is FullCalendar, which `fullcalendar.tsx` loads from jsDelivr the first time
  the calendar is opened.
- `skills/session-archive/SKILL.md` and `.claude-plugin/` — the plugin. tagpr bumps the version in both
  `package.json` and `.claude-plugin/plugin.json`. The `publish` job in `.github/workflows/tagpr.yaml` attaches
  `bun build --compile` executables to each release, which `mise use github:sters/ai-session-archive` installs. The
  compiled binary embeds the web page bundle, so anything read from disk at runtime would break it.

## Conventions

- **Keep the tool generic.** This is a public, general-purpose repository: nothing in it may depend on or point to a
  specific company, business, product or codebase. That covers code, test fixtures, comments, docs, the skill and
  commit messages, and it includes org and repo names, identifiers and file paths, ticket keys, internal tool or
  stack descriptions, and business-domain vocabulary. An example taken from a real session is rewritten into a
  neutral one (`acme/widgets`, `my-app`, users / orders, `PROJ-123`) before it lands; swapping only the org name is
  not enough. The repository's own address (`sters/ai-session-archive`) and its author are the exception.
- **Never commit anything read from real transcripts or the database.** Fixtures are written by hand.
- **`bun.lock` must not carry a registry URL.** A mirror configured in `~/.npmrc` gets recorded as each package's
  tarball URL and CI cannot reach it. After `bun install`, clear them:
  `sed -i '' -E 's#"https://registry\.[^"]*/-/[^"]*\.tgz"#""#' bun.lock`.
- Runtime dependencies stay at zero; use Bun built-ins (`bun:sqlite`, `Bun.file`, `Bun.Glob`) and `node:` modules.
- `summarize` runs the `claude` CLI rather than the Claude Agent SDK. The SDK runs that same binary underneath but
  ships its own copy, a platform package of several hundred MB, which every install would carry, for `search`
  too. A summary needs only one text reply, which `claude -p` gives on stdout. What the SDK would add is working
  without `claude` on `PATH`; revisit it if that becomes a need.
