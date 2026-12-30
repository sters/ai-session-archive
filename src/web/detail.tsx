/// <reference lib="dom" />
/** @jsx h */
import type { Block, ModelUsage, PR } from "../calendar";
import { compact, duration, int, timeOfDay, usd } from "./format";
import type { FcEvent } from "./fullcalendar";
import { h, type Child } from "./h";

// The pane describing one block and its session, on the calendar page and beside a session's messages.

const FILES_SHOWN = 15;

const dateAndTime = new Intl.DateTimeFormat("en-US", {
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
const muted = (text: string) => <span class="muted">{text}</span>;
const row = (k: string, v: Child) => [<dt>{k}</dt>, <dd>{v}</dd>];
const estimable = (text: string, estimated: boolean | undefined) => (
  <span>
    {text}
    {estimated && <span class="est">estimated</span>}
  </span>
);

function chips(map: Record<string, number> | undefined) {
  const entries = Object.entries(map ?? {}).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return muted("-");
  return (
    <div class="chips">
      {entries.map(([k, n]) => (
        <span class="chip">
          {k}
          <span class="n num">{n}</span>
        </span>
      ))}
    </div>
  );
}

function prList(prs: PR[]) {
  if (!prs.length) return muted("-");
  return (
    <div>
      {prs.map((p) => {
        const label = `${p.repository}#${p.number}`;
        // The URL came from a transcript, so a `javascript:` link must not become clickable.
        if (!p.url.startsWith("https://")) return <div>{label}</div>;
        return (
          <div>
            <a href={p.url} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          </div>
        );
      })}
    </div>
  );
}

function fileList(files: string[], cwd: string) {
  if (!files.length) return muted("-");
  const rel = (f: string) => (cwd && f.startsWith(`${cwd}/`) ? f.slice(cwd.length + 1) : f);
  const li = (f: string) => <li title={f}>{rel(f)}</li>;
  const rest = files.slice(FILES_SHOWN);
  return (
    <div>
      <ul class="files">{files.slice(0, FILES_SHOWN).map(li)}</ul>
      {rest.length > 0 && (
        <details>
          <summary>{rest.length} more</summary>
          <ul class="files">{rest.map(li)}</ul>
        </details>
      )}
    </div>
  );
}

const changedLines = (added: number, removed: number) => (
  <span class="num">
    <span class="add">+{int(added)}</span> <span class="del">−{int(removed)}</span>
  </span>
);

function usageTable(usage: Record<string, ModelUsage> | undefined) {
  const rows = Object.entries(usage ?? {});
  if (!rows.length) return null;
  return (
    <div class="table-wrap">
      <table class="usage num">
        <thead>
          <tr>
            {["Model", "Input", "Output", "Cache read", "Cache write", "Cost"].map((c) => (
              <th>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([model, u]) => (
            <tr>
              <td>{model}</td>
              <td>{int(u.inputTokens)}</td>
              <td>{int(u.outputTokens)}</td>
              <td>{int(u.cacheReadInputTokens)}</td>
              <td>{int(u.cacheCreationInputTokens)}</td>
              <td>{usd(u.costUSD)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function tokenChips(tokens: NonNullable<Block["tokens"]>) {
  return (
    <div class="chips">
      {Object.entries(tokens).map(([model, t]) => (
        <span
          class="chip"
          title={`Input ${int(t.input)} / Output ${int(t.output)} / Cache read ${int(t.cacheRead)} / Cache write ${int(t.cacheWrite5m + t.cacheWrite1h)}`}
        >
          {model}
          <span class="n num">{`out ${compact(t.output)} · read ${compact(t.cacheRead)}`}</span>
        </span>
      ))}
    </div>
  );
}

function active(b: Block): Child {
  if (!b.active.length) return muted("not recorded");
  const spans = `${b.active.length} ${b.active.length === 1 ? "span" : "spans"}`;
  return estimable(`${duration(b.activeMs)} (${spans})`, b.activeEstimated);
}

type SessionInfo = FcEvent["extendedProps"]["session"];

const blockRows = (b: Block, s: SessionInfo): Child => [
  row("Active", active(b)),
  row("Cost", estimable(usd(b.costUSD), s.costEstimated)),
  b.tokens && row("Tokens", tokenChips(b.tokens)),
  row("Changed lines", changedLines(b.linesAdded, b.linesRemoved)),
  row("Prompts", `${int(b.prompts)} / ${int(b.messages)} messages`),
  row("PRs", prList(b.prs)),
  row("Models", chips(b.models)),
  row("Tools", chips(b.tools)),
  b.skills && row("Skills", chips(b.skills)),
  b.mcp && row("MCP", chips(b.mcp)),
  b.errors > 0 && row("API errors", String(b.errors)),
  row("Edited files", fileList(b.files, s.cwd)),
];

const sessionTotals = (s: SessionInfo): Child => [
  row("Blocks", String(s.blocks)),
  row("Active", duration(s.activeMs)),
  row("Cost", estimable(usd(s.costUSD), s.costEstimated)),
  row("Changed lines", changedLines(s.linesAdded, s.linesRemoved)),
  row("PRs", prList(s.prs)),
];

const sessionMeta = (s: SessionInfo): Child => [
  row("Project", s.cwd || "-"),
  row("Branch", s.branch || "-"),
  row("Entrypoint", s.entrypoint || "-"),
  row("Version", s.version || "-"),
  row("Session", s.slug ? `${s.id} (${s.slug})` : s.id),
];

// The shell command that goes on with the session.
function continueCommand(s: SessionInfo): string {
  const cd = s.cwd ? `cd ${shellQuote(s.cwd)} && ` : "";
  if (!s.transcriptGone) return `${cd}claude --resume ${s.id}`;
  // A session whose transcript is gone cannot be resumed; a new one reads it back from the archive.
  const show = `ai-session-archive show ${s.id}`;
  const prompt = `Continue session ${s.id}, whose transcript was deleted. Read it from the archive first: \`${show} --role user,assistant\` gives the exchange, and \`${show} --lines <from>-<to>\` the tool calls of the part you need. Then pick up where it left off.`;
  return `${cd}claude ${shellQuote(prompt)}`;
}

function commandBox(command: string) {
  const copy = (e: Event) => {
    const button = e.currentTarget as HTMLElement;
    navigator.clipboard.writeText(command).then(
      () => (button.textContent = "Copied"),
      () => (button.textContent = "Failed"),
    );
  };
  return (
    <div class="cmd">
      <code>{command}</code>
      <button type="button" onClick={copy}>
        Copy
      </button>
    </div>
  );
}

export function detailOf(ev: FcEvent, openLink = true): HTMLElement {
  const { session: s, block: b } = ev.extendedProps;
  const when = `${dateAndTime.format(b.start)} – ${timeOfDay.format(b.end)} (${duration(b.end - b.start)})`;
  return (
    <div>
      <h3>{ev.title || "(untitled)"}</h3>
      <div class="when">{when}</div>
      {s.transcriptGone && (
        <p class="muted">The transcript was deleted, so this starts a new session that reads the archived one.</p>
      )}
      {commandBox(continueCommand(s))}
      {/* A session that was not split into several blocks is the block itself, so its totals would only repeat the
          block's figures. */}
      <h4>{s.blocks > 1 ? "This block" : "Session"}</h4>
      <dl>
        {blockRows(b, s)}
        {s.blocks === 1 && sessionMeta(s)}
      </dl>
      {s.blocks > 1 && [
        <h4>Whole session</h4>,
        <dl>
          {sessionTotals(s)}
          {sessionMeta(s)}
        </dl>,
      ]}
      {usageTable(s.usage)}
      {openLink && (
        <a class="open-archive" href={`/?${new URLSearchParams({ s: s.id })}`}>
          Open session messages
        </a>
      )}
    </div>
  );
}
