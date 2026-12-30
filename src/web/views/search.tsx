/// <reference lib="dom" />
/** @jsx h */
import { local, type Hit, type ListedSession } from "../../query";
import { getJSON, h, highlighter, termsOf, type Child, type View } from "../h";
import { session, sessionHref } from "./session";

const sessionRow = (s: ListedSession) => (
  <div class="row">
    {s.structured === 1 && <span class="badge">StructuredOutput</span>}
    <a href={sessionHref(s.id, [])}>{s.title ?? s.id}</a>
    <div class="meta">
      {local(s.first_ts)} {s.cwd ?? "-"}
    </div>
  </div>
);

function hitRows(hits: Hit[], terms: string[]): Child {
  if (hits.length === 0) return <p>No matches.</p>;
  const { highlight } = highlighter(terms);
  return hits.map((m) => (
    <div class="row">
      <div class="meta">
        {local(m.ts)} <a href={sessionHref(m.id, terms)}>{m.id}</a> {m.cwd ?? "-"}
      </div>
      <div>
        <b>{m.role === "tool" ? `tool:${m.tool}` : m.role}</b> {highlight(m.text)}
      </div>
    </div>
  ));
}

// `/` lists the latest sessions, `/?q=` the messages found, and `/?s=` one session.
export const search: View = async (params, signal) => {
  const terms = termsOf(params);
  const id = params.get("s");

  async function page(): Promise<{ title: string; content: Child; aside?: Child }> {
    if (id) return session(id, terms, signal);
    const content = terms.length
      ? hitRows(await getJSON<Hit[]>(`/api/search?${params}`, signal), terms)
      : (await getJSON<ListedSession[]>(`/api/sessions?${params}`, signal)).map(sessionRow);
    return { title: "ai-session-archive", content };
  }

  const { title, content, aside } = await page();
  const input = <input name="q" placeholder="terms (all must match; a|b for either)" value={params.get("q") ?? ""} />;
  const main = (
    <div class="page search">
      <form action="/">
        {input}
        <input name="project" placeholder="project (e.g. acme/widgets)" value={params.get("project") ?? ""} />
        <input name="since" type="date" value={params.get("since") ?? ""} />
        <button>Search</button>
      </form>
      {content}
    </div>
  );
  return {
    title,
    body: aside ? (
      <div class="session-view">
        {main}
        {aside}
      </div>
    ) : (
      main
    ),
    mounted: () => {
      if (id) document.querySelector("mark")?.scrollIntoView({ block: "center" });
      else input.focus();
    },
  };
};
