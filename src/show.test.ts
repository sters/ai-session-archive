import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./db";
import { alternatives, parseTerms, search, snippet } from "./query";

let dir: string | undefined;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

function fixture(path: string) {
  const db = openDb(path);
  const session = db.query("INSERT INTO sessions (id, parent_id, file_path, project_dir) VALUES (?, ?, ?, 'p')");
  session.run("s1", null, "a.jsonl");
  session.run("agent-a", "s1", "b.jsonl");
  // A second file under the same id: `show` prints it after the first one's messages and subagents.
  session.run("s1", null, "c.jsonl");
  const message = db.query("INSERT INTO messages (session, ts, role, tool, text) VALUES (?, ?, ?, ?, ?)");
  message.run(1, "2026-10-01T00:00:00Z", "user", null, "ログインが\n遅い");
  message.run(
    1,
    "2026-10-01T00:01:00Z",
    "assistant",
    null,
    "first line\nsecond line\nthe login query has no index\nend",
  );
  message.run(1, "2026-10-01T00:02:00Z", "tool", "Bash", '{"command":"grep -rn timeout"}');
  message.run(3, "2026-10-01T00:03:00Z", "assistant", null, "checked\nthe auth timeout");
  return db;
}

test("a term matches any of its alternatives, and every term has to match", () => {
  const db = fixture(":memory:");
  const texts = (...terms: string[]) => search(db, terms, { limit: 10 }).map((h) => h.text.split("\n")[0]);
  expect(texts("login|ログイン")).toEqual(["first line", "ログインが"]);
  expect(texts("LOGIN | auth")).toEqual(["checked", "first line"]);
  expect(texts("login|auth", "timeout|タイムアウト")).toEqual(["checked"]);
  // Holding two alternatives does not list a message twice.
  expect(texts("login|query")).toEqual(["first line"]);
  expect(alternatives("|a||b|")).toEqual(["a", "b"]);
  expect(alternatives("||")).toEqual(["||"]);
  expect(parseTerms(" a | b  c ")).toEqual(["a|b", "c"]);
  expect(snippet(`${"x".repeat(500)} login`, ["ログイン|login"])).toContain("login");
});

test("search names the lines of show that a hit is on", async () => {
  dir = mkdtempSync(join(tmpdir(), "csa-"));
  const path = join(dir, "a.sqlite");
  fixture(path).close();
  const cli = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "../bin/ai-session-archive.ts"), ...args], {
      env: { ...process.env, AI_SESSION_ARCHIVE_DB: path },
    });
    return await p.stdout.text();
  };
  const at = [...(await cli("search", "login|ログイン|timeout")).matchAll(/\(lines (\d+)-(\d+), match at (\d+)\)/g)];
  expect(at).toHaveLength(3); // the fourth is past the three shown per session
  const shown = await Promise.all(
    at.map(async ([, from, to, match]) => [
      (await cli("show", "s1", "--lines", `${from}-${to}`)).split("\n").filter((l) => /^\d+: /.test(l)).length,
      (await cli("show", "s1", "--lines", match!)).split("\n")[0]!.replace(/^\d+: /, ""),
    ]),
  );
  expect(shown).toEqual([
    [3, "the auth timeout"],
    [2, '{"command":"grep -rn timeout"}'],
    [5, "the login query has no index"],
  ]);
});
