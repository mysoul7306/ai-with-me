import { Database } from "bun:sqlite";
import { join } from "node:path";

// A claude-mem.db with only what src/db.js reads. Column names and nullability
// follow claude-mem's own schema: memory_session_id is null until the session's
// first hook answer, platform_source is not null, a session has one summary row.

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const tables = ({ observedModel, observationTitle }) => [
  `CREATE TABLE sdk_sessions (
     id INTEGER PRIMARY KEY AUTOINCREMENT, memory_session_id TEXT UNIQUE, project TEXT,
     platform_source TEXT NOT NULL DEFAULT 'claude', user_prompt TEXT, started_at_epoch INTEGER,
     custom_title TEXT${observedModel ? ", observed_model TEXT" : ""})`,
  `CREATE TABLE session_summaries (
     id INTEGER PRIMARY KEY AUTOINCREMENT, memory_session_id TEXT NOT NULL,
     request TEXT, investigated TEXT, completed TEXT, created_at_epoch INTEGER)`,
  `CREATE TABLE observations (
     id INTEGER PRIMARY KEY AUTOINCREMENT, memory_session_id TEXT NOT NULL,
     type TEXT${observationTitle ? ", title TEXT" : ""})`,
  "CREATE INDEX idx_summaries_session ON session_summaries(memory_session_id)",
  "CREATE INDEX idx_observations_session ON observations(memory_session_id)",
];

function insert(db, table, row) {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(row));
}

/**
 * Creates <dir>/claude-mem.db and returns { path, add, run, close }.
 * add({ id, agent, project, startedAt, prompt, customTitle, model,
 *       summaries: [{ request, investigated, completed, at }],
 *       observations: [{ type, title, count }] })
 */
export function createMemDb(dir, { observedModel = true, observationTitle = true } = {}) {
  const path = join(dir, "claude-mem.db");
  const db = new Database(path, { create: true });
  for (const sql of tables({ observedModel, observationTitle })) db.run(sql);

  const add = ({ id, agent = "claude", project = "atlas", startedAt, prompt = "Please look at the failing build", customTitle = null, model = null, summaries = [], observations = [] }) => {
    insert(db, "sdk_sessions", {
      memory_session_id: id, project, platform_source: agent, user_prompt: prompt, started_at_epoch: startedAt, custom_title: customTitle,
      ...(observedModel ? { observed_model: model } : {}),
    });
    summaries.forEach(({ request = null, investigated = null, completed = null, at = startedAt }, i) => {
      insert(db, "session_summaries", { memory_session_id: id, request, investigated, completed, created_at_epoch: at + i });
    });
    for (const { type = "change", title = null, count = 1 } of observations) {
      for (let i = 0; i < count; i++) insert(db, "observations", { memory_session_id: id, type, ...(observationTitle ? { title } : {}) });
    }
  };

  return {
    path,
    // One transaction per batch: a few hundred demo sessions take milliseconds.
    add: (...sessions) => db.transaction(() => sessions.forEach(add))(),
    run: (sql, ...params) => db.prepare(sql).run(...params),
    close: () => db.close(),
  };
}

// The usual session: one summary, one observation.
export function toldSession({ title = "Fixed the login redirect", done = "Redirect goes home again.", ...session }) {
  return { summaries: [{ request: title, investigated: "", completed: done }], observations: [{ type: "bugfix", title: "Redirect loop found" }], ...session };
}
