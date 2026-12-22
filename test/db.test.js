import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import en from "../i18n/en.json";
import { DAY, HOUR, MINUTE, toldSession } from "./support/mem-db.js";
import { createSandbox } from "./support/sandbox.js";

const DB = "src/db.js";
const stats = { from: DB, get: "getStats" };
const history = (limit = 100, options = {}) => ({ from: DB, get: "getJourneyHistory", args: [limit, options] });
const between = (start, end) => ({ from: DB, get: "getSessionsBetween", args: [start, end] });
const status = { from: DB, get: "dbStatus" };

const now = Date.now();
const ago = (hours) => now - hours * HOUR;
const fillTemplate = (template) => template.replace(/\{\{(\w+)\}\}/g, (_, key) => ({ userName: "Alex", role: "Software Engineer", aiName: "Codex" })[key] ?? "42");

const ids = (rows) => rows.map((r) => r.id);
const byId = (rows, id) => rows.find((r) => r.id === id);
const agentRow = (result, id) => result.agents.find((a) => a.id === id);

async function withSandbox(options, use) {
  const sandbox = createSandbox(options);
  try {
    return await use(sandbox);
  } finally {
    await sandbox.remove();
  }
}

// One database with one session per case; each test reads what it is about.
const SESSIONS = [
  toldSession({ id: "claude-1", agent: "claude", project: "atlas", startedAt: ago(1), model: "claude-opus-5-6" }),
  toldSession({ id: "claude-2", agent: "Claude", project: "pulse", startedAt: ago(2), model: "<synthetic>" }),
  toldSession({ id: "claude-3", agent: "  claude ", project: "atlas/worktree", startedAt: ago(3) }),
  toldSession({ id: "codex-1", agent: "codex", project: "ledger", startedAt: ago(4), observations: [{ type: "change", title: "One", count: 5 }] }),
  toldSession({ id: "gemini-live", agent: "gemini", project: "atlas", startedAt: ago(5) }),
  toldSession({ id: "gemini-import", agent: "gemini-cli", project: "atlas", startedAt: ago(6) }),
  toldSession({ id: "agy-1", agent: "antigravity-cli", project: "lantern", startedAt: ago(7) }),
  toldSession({ id: "unknown-1", agent: "space-robot", project: "lantern", startedAt: ago(8) }),

  // Codex writes no summary: told by its observation titles.
  { id: "titles-only", agent: "codex", project: "ledger", startedAt: ago(9), observations: [
    { type: "discovery", title: "Found the clock skew" }, { type: "bugfix", title: "  Clamped the offset " }, { type: "bugfix", title: "Clamped the offset" }, { type: "change", title: null }, { type: "change", title: "Dropped the workaround" },
  ] },
  { id: "named-no-summary", agent: "codex", project: "ledger", startedAt: ago(10), customTitle: "Clock work", observations: [{ title: "Found the clock skew" }] },
  { id: "prompt-only", agent: "codex", project: "hidden-by-silence", startedAt: ago(11) },
  // Two summaries: what was asked comes from the first, what was done from the last that says so.
  toldSession({ id: "two-summaries", startedAt: ago(12), summaries: [
    { request: "First request", completed: "Half done." }, { request: "Second request", completed: "All done." }, { request: "Third request", completed: null },
  ] }),
  toldSession({ id: "many-types", startedAt: ago(13), observations: [{ type: "discovery" }, { type: "feature", count: 3 }, { type: "bugfix", count: 2 }, { type: "change", count: 2 }, { type: null, count: 5 }] }),
  toldSession({ id: "in-seconds", agent: "space-robot", startedAt: Math.floor(ago(14) / 1000) }),
  toldSession({ id: "no-project", project: null, startedAt: ago(15) }),
  toldSession({ id: "just-started", project: "tower", startedAt: now - MINUTE }),

  // The app's own calls, recorded by three tools.
  toldSession({ id: "self-claude", agent: "claude", project: "self", startedAt: ago(16), prompt: fillTemplate(en.prompts.avatarDecor) }),
  toldSession({ id: "self-codex", agent: "codex", project: "self", startedAt: ago(17), prompt: fillTemplate(en.prompts.philosophy) }),
  toldSession({ id: "self-agy", agent: "antigravity-cli", project: "self", startedAt: ago(18), prompt: fillTemplate(en.prompts.mood) }),

  toldSession({ id: "hidden", project: "secret", startedAt: ago(19) }),
  toldSession({ id: "hidden-child", project: "secret/worktree", startedAt: ago(20) }),
  toldSession({ id: "hidden-lookalike", project: "secrets", startedAt: ago(21) }),
  toldSession({ id: "oldest", startedAt: now - 9.5 * DAY }),
];
const NOT_SHOWN = ["prompt-only", "self-claude", "self-codex", "self-agy", "hidden", "hidden-child"];
const SHOWN = SESSIONS.map((s) => s.id).filter((id) => !NOT_SHOWN.includes(id));

describe("one database, several tools", () => {
  let sandbox, all, rows, opened;
  beforeAll(async () => {
    sandbox = createSandbox({ config: { journey: { excludedProjectNames: ["secret"], agentLabels: { "Space-Robot": "Space Robot 9" } } } });
    sandbox.db.add(...SESSIONS);
    const { results, stderr } = await sandbox.probe([stats, history(), status]);
    if (!results) throw new Error(stderr);
    [all, rows, opened] = results;
  });
  afterAll(() => sandbox.remove());

  test("the database is the sandbox's", () => {
    expect(opened).toEqual({ available: true, path: sandbox.db.path, message: null, kind: null });
  });

  test("history: every told session, newest first, without the ones just started", () => {
    expect(ids(rows)).toEqual(SHOWN.filter((id) => id !== "just-started"));
  });

  test("stats: totals are the sums over the agents", () => {
    expect(all.totalSessions).toBe(SHOWN.length);
    expect(all.agents.reduce((n, a) => n + a.sessions, 0)).toBe(all.totalSessions);
    expect(all.agents.reduce((n, a) => n + a.observations, 0)).toBe(all.totalObservations);
    const observations = SESSIONS.filter((s) => SHOWN.includes(s.id)).flatMap((s) => s.observations).reduce((n, o) => n + (o.count ?? 1), 0);
    expect(all.totalObservations).toBe(observations);
    expect(all.daysTogether).toBe(10);
    expect(all.firstSessionAt).toBe(new Date(now - 9.5 * DAY).toISOString());
  });

  test("stats: one entry per tool, busiest first, whatever the spelling", () => {
    expect(all.agents.map((a) => [a.id, a.sessions])).toEqual([["claude", 9], ["codex", 3], ["gemini", 2], ["space-robot", 2], ["antigravity", 1]]);
    expect(agentRow(all, "codex")).toMatchObject({ label: "Codex", observations: 5 + 5 + 1, lastSessionAt: new Date(ago(4)).toISOString() });
    expect(agentRow(all, "gemini")).toMatchObject({ label: "Gemini CLI", firstSessionAt: new Date(ago(6)).toISOString() });
    expect(agentRow(all, "antigravity").label).toBe("Antigravity");
  });

  test("a tool the app does not know keeps its name, or gets the one from config.json", () => {
    expect(byId(rows, "unknown-1")).toMatchObject({ agent: "space-robot", agentLabel: "Space Robot 9" });
    expect(byId(rows, "unknown-1").agentColor).toMatch(/^#[0-9A-F]{6}$/i);
  });

  test("stats: projects without the hidden, the silent and the unnamed", () => {
    expect(all.projects).toEqual(["atlas", "atlas/worktree", "lantern", "ledger", "pulse", "secrets", "tower"]);
  });

  test("a session with a summary is told by it", () => {
    expect(byId(rows, "claude-1")).toMatchObject({ title: "Fixed the login redirect", description: "Redirect goes home again.", project: "atlas", agent: "claude", summarized: true, model: "claude-opus-5-6" });
    expect(byId(rows, "two-summaries")).toMatchObject({ title: "First request", description: "All done." });
    expect(byId(rows, "no-project").project).toBe("General");
  });

  test("a session without a summary is told by its observation titles", () => {
    expect(byId(rows, "titles-only")).toMatchObject({ title: "Found the clock skew", description: "Clamped the offset · Dropped the workaround", summarized: false });
    expect(byId(rows, "named-no-summary")).toMatchObject({ title: "Clock work", description: "Found the clock skew", summarized: false });
  });

  test("types come most frequent first, without empty ones", () => {
    expect(byId(rows, "many-types").types).toEqual(["feature", "bugfix", "change", "discovery"]);
  });

  test("a name the CLI puts on its own messages is not a model", () => {
    expect(byId(rows, "claude-2").model).toBeNull();
    expect(byId(rows, "claude-3").model).toBeNull();
  });

  test("a start time in seconds is read as such", () => {
    expect(byId(rows, "in-seconds").startedAt).toBe(new Date(Math.floor(ago(14) / 1000) * 1000).toISOString());
    expect(new Date(agentRow(all, "space-robot").firstSessionAt).getFullYear()).toBeGreaterThan(2000);
  });

  test("history of one agent, by any spelling of its name", async () => {
    const names = ["codex", "gemini", "gemini-cli", " GEMINI ", "antigravity-cli", "no-such-tool"];
    const { results } = await sandbox.probe(names.map((agent) => history(100, { agent })));
    const gemini = ["gemini-live", "gemini-import"];
    expect(results.map(ids)).toEqual([["codex-1", "titles-only", "named-no-summary"], gemini, gemini, gemini, ["agy-1"], []]);
  });

  test("the limit counts shown sessions only", async () => {
    const { results } = await sandbox.probe([history(3), history(2, { agent: "codex" })]);
    expect(results.map(ids)).toEqual([["claude-1", "claude-2", "claude-3"], ["codex-1", "titles-only"]]);
  });

  test("sessions between two times: start included, end not, same filters", async () => {
    const { results } = await sandbox.probe([between(ago(9), ago(4)), between(ago(21), ago(16))]);
    expect(results.map(ids)).toEqual([["gemini-live", "gemini-import", "agy-1", "unknown-1", "titles-only"], ["hidden-lookalike"]]);
  });

  test("past calls of the app are counted apart", async () => {
    expect((await sandbox.probe([{ from: DB, get: "selfRefSessionCount" }])).results).toEqual([3]);
  });

  test("journey.agents narrows everything, by any spelling", async () => {
    sandbox.configure({ journey: { agents: ["Codex", "gemini-cli"], excludedProjectNames: ["secret"] } });
    const { results: [narrowed, list, claudeOnly, week] } = await sandbox.probe([stats, history(), history(100, { agent: "claude" }), between(0, now)]);
    expect(narrowed.agents.map((a) => a.id)).toEqual(["codex", "gemini"]);
    expect(narrowed.totalSessions).toBe(5);
    expect(narrowed.projects).toEqual(["atlas", "ledger"]);
    expect(ids(list)).toEqual(["codex-1", "gemini-live", "gemini-import", "titles-only", "named-no-summary"]);
    expect(ids(week)).toEqual(ids(list));
    expect(claudeOnly).toEqual([]);
  });
});

describe("databases of other versions", () => {
  test("without the optional columns there is no model and no title, and nothing fails", () =>
    withSandbox({ db: { observedModel: false, observationTitle: false } }, async (sandbox) => {
      sandbox.db.add(toldSession({ id: "a", startedAt: ago(1) }), { id: "b", agent: "codex", startedAt: ago(2), observations: [{ type: "change" }] });
      const { results: [rows] } = await sandbox.probe([history()]);
      expect(rows.map((r) => [r.id, r.title, r.model])).toEqual([["a", "Fixed the login redirect", null], ["b", "Session", null]]);
    }));

  test("a column that claude-mem adds while the app runs is picked up", () =>
    withSandbox({ db: { observedModel: false } }, async (sandbox) => {
      sandbox.db.add(toldSession({ id: "a", startedAt: ago(1) }));
      const { results } = await sandbox.probe([
        history(),
        { sql: "ALTER TABLE sdk_sessions ADD COLUMN observed_model TEXT" },
        { sql: "UPDATE sdk_sessions SET observed_model = ?", params: ["claude-opus-5-6"] },
        history(),
      ]);
      expect([results[0][0].model, results[3][0].model]).toEqual([null, "claude-opus-5-6"]);
    }));

  test("a missing file is reported as missing, and reads answer empty", () =>
    withSandbox({ db: false }, async (sandbox) => {
      const { results } = await sandbox.probe([status, stats, history()]);
      expect(results[0]).toMatchObject({ available: false, kind: "missing" });
      expect(results[1]).toMatchObject({ totalSessions: 0, agents: [], projects: [] });
      expect(results[2]).toEqual([]);
    }));

  test("a missing column is reported by name", () =>
    withSandbox({}, async (sandbox) => {
      sandbox.db.run("ALTER TABLE sdk_sessions DROP COLUMN custom_title");
      const { results } = await sandbox.probe([status]);
      expect(results[0]).toMatchObject({ available: false, kind: "schema" });
      expect(results[0].message).toContain("sdk_sessions.custom_title");
    }));
});

describe("rows that change after they were read", () => {
  // claude-mem inserts a session with a null memory_session_id and fills it in
  // a moment later, without adding a row.
  test("the app's own call is hidden once claude-mem gives it an id", () =>
    withSandbox({}, async (sandbox) => {
      sandbox.db.add(toldSession({ id: "real", startedAt: ago(1) }));
      sandbox.db.add({ id: null, agent: "codex", startedAt: ago(2), prompt: fillTemplate(en.prompts.avatarDecor) });
      const { results } = await sandbox.probe([
        history(),
        { sql: "UPDATE sdk_sessions SET memory_session_id = 'late' WHERE memory_session_id IS NULL" },
        { sql: "INSERT INTO session_summaries (memory_session_id, request, completed, created_at_epoch) VALUES ('late', 'r', 'done', 1)" },
        history(),
      ]);
      expect(ids(results[0])).toEqual(["real"]);
      expect(ids(results[3])).toEqual(["real"]);
    }));
});

describe("agent names", () => {
  test("a row with an empty tool name can be filtered by the id it is listed under", () =>
    withSandbox({}, async (sandbox) => {
      sandbox.db.add(toldSession({ id: "nameless", agent: "", startedAt: ago(1) }));
      const { results: [all] } = await sandbox.probe([stats]);
      const { results: [rows] } = await sandbox.probe([history(100, { agent: all.agents[0].id })]);
      expect(ids(rows)).toEqual(["nameless"]);
    }));

  // claude-mem stores Claude Code as "claude" and every Antigravity name as
  // "antigravity-cli"; a person writes "claude-code" or "agy" in config.json.
  test("the names a person would write select the agent claude-mem recorded", () =>
    withSandbox({ config: { journey: { agents: ["claude-code", "Codex CLI", "agy"] } } }, async (sandbox) => {
      sandbox.db.add(
        toldSession({ id: "c", agent: "claude", startedAt: ago(1) }),
        toldSession({ id: "x", agent: "codex", startedAt: ago(2) }),
        toldSession({ id: "a", agent: "antigravity-cli", startedAt: ago(3) }),
        toldSession({ id: "g", agent: "gemini", startedAt: ago(4) }),
      );
      const { results: [shown, onRecord] } = await sandbox.probe([stats, { from: DB, get: "recordedAgentIds" }]);
      expect(shown.agents.map((a) => a.id).sort()).toEqual(["antigravity", "claude", "codex"]);
      expect(shown.totalSessions).toBe(3);
      expect([...onRecord].sort()).toEqual(["antigravity", "claude", "codex", "gemini"]);
    }));

  test("a name that is also a property of every object is a plain name", () =>
    withSandbox({ db: false }, async (sandbox) => {
      const { results } = await sandbox.probe([{ from: "src/agents.js", get: "agentId", args: ["constructor"] }]);
      expect(results).toEqual(["constructor"]);
    }));
});
