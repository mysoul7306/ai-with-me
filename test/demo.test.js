import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { createDemoDb } from "./support/demo-db.js";
import { createSandbox } from "./support/sandbox.js";

// The demo database feeds the README screenshot, so the first screen has to
// show what the page can do.
describe("the demo database", () => {
  let sandbox, made, stats, rows;
  beforeAll(async () => {
    sandbox = createSandbox({ db: false });
    made = createDemoDb(sandbox.memDir);
    const { results } = await sandbox.probe([{ from: "src/db.js", get: "getStats" }, { from: "src/db.js", get: "getJourneyHistory", args: [500] }]);
    [stats, rows] = results;
  });
  afterAll(() => sandbox.remove());

  test("shows every told session and none with a prompt only", () => {
    expect(stats.totalSessions).toBe(made.told);
    expect(rows).toHaveLength(made.told);
    expect(made.promptOnly).toBeGreaterThan(0);
  });

  test("has four tools, claude first, in six projects", () => {
    expect(stats.agents[0].id).toBe("claude");
    expect(stats.agents.map((a) => a.id).toSorted()).toEqual(["antigravity", "claude", "codex", "gemini"]);
    expect(stats.projects).toHaveLength(6);
  });

  test("mixes tools, types, models and unsummarized sessions on the first screen", () => {
    const first = rows.slice(0, 8);
    expect(new Set(first.map((r) => r.agent)).size).toBe(4);
    expect(Math.max(...first.map((r) => r.types.length))).toBeGreaterThanOrEqual(10);
    expect(first.some((r) => r.model) && first.some((r) => !r.model)).toBe(true);
    expect(first.some((r) => !r.summarized)).toBe(true);
  });

  test("is the same on every run", () => {
    const again = join(sandbox.root, "again");
    mkdirSync(again);
    const now = Date.now();
    const dump = (dir) => {
      const db = new Database(createDemoDb(dir, now).path, { readonly: true });
      const content = JSON.stringify([db.query("SELECT * FROM sdk_sessions").all(), db.query("SELECT * FROM observations").all()]);
      db.close();
      return content;
    };
    expect(dump(join(again, "a"))).toBe(dump(join(again, "b")));
  });
});
