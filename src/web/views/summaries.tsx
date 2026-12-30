/// <reference lib="dom" />
/** @jsx h */
import { addDays, parseDay } from "../../date";
import type { Summary } from "../../summary";
import { statsLine } from "../../totals";
import { getJSON, h, highlighter, termsOf, type Child, type Highlighter, type View } from "../h";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)）」]+)/;

// Links only http(s) URLs: the text came from transcripts, so a `javascript:` link must not become clickable.
function link(href: string, label: Child): Child {
  return /^https?:\/\//.test(href) ? (
    <a href={href} target="_blank" rel="noreferrer">
      {label}
    </a>
  ) : (
    label
  );
}

function inline(text: string, marks: Highlighter): Child[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return marks.highlight(part);
    if (part.startsWith("`")) {
      const code = part.slice(1, -1);
      const inner = <code>{marks.highlight(code)}</code>;
      return SESSION_ID.test(code) ? <a href={`/?s=${code}`}>{inner}</a> : inner;
    }
    if (part.startsWith("**")) return <b>{inline(part.slice(2, -2), marks)}</b>;
    const md = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (md) return link(md[2]!, inline(md[1]!, marks));
    return link(part, part);
  });
}

const isTableRow = (line: string) => /^\s*\|/.test(line);

function table(lines: string[], marks: Highlighter): HTMLElement {
  const rows = lines
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.trim()),
    )
    // The rule below the header.
    .filter((cells) => !cells.every((c) => /^:?-+:?$/.test(c)));
  const [head, ...body] = rows;
  return (
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            {head?.map((c) => (
              <th>{inline(c, marks)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((r) => (
            <tr>
              {r.map((c) => (
                <td>{inline(c, marks)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The Markdown that summaries are written in: headings, nested lists, tables, fenced code, rules and paragraphs.
function markdown(src: string, marks: Highlighter): HTMLElement {
  const root = <div class="body" />;
  const lines = src.split("\n");
  let i = 0;
  // The lines from `i` on for which `test` holds; moves `i` past them.
  const takeWhile = (test: (line: string) => boolean) => {
    const from = i;
    while (i < lines.length && test(lines[i]!)) i++;
    return lines.slice(from, i);
  };

  let para: string[] = [];
  const endParagraph = () => {
    if (para.length) root.append(<p>{inline(para.join(" "), marks)}</p>);
    para = [];
  };

  // Open lists, innermost last, with the indent of their items.
  let lists: { el: HTMLElement; indent: number }[] = [];
  const addItem = (indent: number, tag: string, text: string) => {
    while (lists.length && lists.at(-1)!.indent > indent) lists.pop();
    if (!lists.length || lists.at(-1)!.indent < indent) {
      const list = h(tag, null);
      (lists.at(-1)?.el.lastElementChild ?? root).append(list);
      lists.push({ el: list, indent });
    }
    lists.at(-1)!.el.append(<li>{inline(text, marks)}</li>);
  };

  while (i < lines.length) {
    const line = lines[i++]!;
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      endParagraph();
      addItem(item[1]!.length, /\d/.test(item[2]!) ? "ol" : "ul", item[3]!);
      continue;
    }
    // A non-blank line indented under a list item continues it.
    if (lists.length && /^\s+\S/.test(line)) {
      lists.at(-1)!.el.lastElementChild?.append(<span> {inline(line.trim(), marks)}</span>);
      continue;
    }
    lists = [];
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (line.startsWith("```")) {
      endParagraph();
      const code = takeWhile((l) => !l.startsWith("```"));
      i++; // the closing fence
      root.append(
        <pre>
          <code>{code.join("\n")}</code>
        </pre>,
      );
    } else if (heading) {
      endParagraph();
      root.append(h(`h${Math.min(6, heading[1]!.length + 2)}`, null, inline(heading[2]!, marks)));
    } else if (isTableRow(line)) {
      endParagraph();
      root.append(table([line, ...takeWhile(isTableRow)], marks));
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      endParagraph();
      root.append(<hr />);
    } else if (line.trim() === "") {
      endParagraph();
    } else {
      para.push(line.trim());
    }
  }
  endParagraph();
  return root;
}

function label(s: Summary): string {
  if (s.period === "month") return s.start.slice(0, 7);
  if (s.period === "week") return `${s.start} – ${addDays(s.start, 6)}`;
  return `${s.start} (${parseDay(s.start).toLocaleDateString(undefined, { weekday: "short" })})`;
}

export const summaries: View = async (params, signal) => {
  const terms = termsOf(params);
  const marks = highlighter(terms);
  const rows = await getJSON<Summary[]>(`/api/summaries?${params}`, signal);
  const select = (
    <select name="period">
      <option value="">All periods</option>
      <option value="day">Day</option>
      <option value="week">Week</option>
      <option value="month">Month</option>
    </select>
  ) as HTMLSelectElement;
  select.value = params.get("period") ?? "";
  return {
    title: "ai-session-archive summaries",
    body: (
      <div class="page summaries">
        <form action="/summaries">
          {select}
          <input name="q" placeholder="terms (all must match; a|b for either)" value={params.get("q") ?? ""} />
          <input name="since" type="date" value={params.get("since") ?? ""} />
          <button>Show</button>
        </form>
        {rows.length === 0 && <p>No summaries. Run `summarize`, or `sync --summarize`.</p>}
        {rows.map((s, i) => (
          <article>
            <details open={i === 0 || terms.length > 0}>
              <summary>
                <span class={`period ${s.period}`}>{s.period}</span>
                {label(s)}{" "}
                {s.model && s.created_at && (
                  <span class="meta">
                    {s.model} · {new Date(s.created_at).toLocaleString()}
                  </span>
                )}
                {s.stats && <div class="stats">{statsLine(s.stats)}</div>}
              </summary>
              {s.text ? markdown(s.text, marks) : <p class="meta">Not summarized yet.</p>}
            </details>
          </article>
        ))}
      </div>
    ),
  };
};
