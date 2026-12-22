import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { claudeMemDataDir } from "./claude-mem-settings.js";
import { isSelfReferentialPrompt } from "./self-ref.js";
import { AGENT_SQL, agentId, agentInfo, shownAgentIds } from "./agents.js";

export const DB_PATH = join(claudeMemDataDir(), "claude-mem.db");

// Columns this app reads. Checked once when the DB is opened so a claude-mem
// schema change fails loudly at startup instead of as an HTML 500 per request.
const REQUIRED_COLUMNS = {
  sdk_sessions: ["memory_session_id", "project", "platform_source", "user_prompt", "started_at_epoch", "custom_title"],
  session_summaries: ["memory_session_id", "request", "investigated", "completed", "created_at_epoch"],
  observations: ["id", "memory_session_id", "type"],
};

// Columns the app uses when they are there. Each is looked for again on every
// history query until it is found, because claude-mem can add a column while
// this handle stays open.
//   sdk_sessions.observed_model (claude-mem >= 13.22.0): the session's model.
//   observations.title: what a session without a summary is shown by.
const OPTIONAL_COLUMNS = {
  observedModel: ["sdk_sessions", "observed_model"],
  observationTitle: ["observations", "title"],
};

const REOPEN_INTERVAL_MS = 60 * 1000;
let db = null;
let optional = {};
let lastOpenAttempt = 0;
// Why the DB cannot be used: { kind: "missing" | "schema" | "open", message }.
let problem = null;

function columnNames(handle, table) {
  return new Set(handle.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));
}

function checkSchema(handle) {
  const missing = [];
  for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
    const present = columnNames(handle, table);
    for (const c of cols) if (!present.has(c)) missing.push(`${table}.${c}`);
  }
  return missing;
}

function hasOptional(handle, name) {
  if (!optional[name]) {
    const [table, column] = OPTIONAL_COLUMNS[name];
    optional = { ...optional, [name]: columnNames(handle, table).has(column) };
  }
  return optional[name];
}

// Opened lazily and retried at most once a minute, so a dashboard installed
// before claude-mem's first run starts showing data without a restart.
function getDb() {
  if (db) return db;
  const now = Date.now();
  if (now - lastOpenAttempt < REOPEN_INTERVAL_MS) return null;
  lastOpenAttempt = now;
  if (!existsSync(DB_PATH)) {
    if (problem?.kind !== "missing") console.warn(`[db] claude-mem.db not found at ${DB_PATH} (will retry every minute)`);
    problem = { kind: "missing", message: "claude-mem.db not found" };
    return null;
  }
  try {
    const handle = new Database(DB_PATH, { readonly: true, create: false });
    const missing = checkSchema(handle);
    if (missing.length > 0) {
      handle.close();
      problem = { kind: "schema", message: `claude-mem DB schema is missing ${missing.join(", ")} (claude-mem >= 12 required)` };
      console.error(`[db] ${problem.message}`);
      return null;
    }
    optional = {};
    db = handle;
    problem = null;
    console.log(`[db] opened ${DB_PATH} (read-only)`);
    return db;
  } catch (err) {
    problem = { kind: "open", message: err.message };
    console.warn(`[db] cannot open ${DB_PATH}: ${err.message}`);
    return null;
  }
}

export function dbStatus() {
  const handle = getDb();
  return {
    available: !!handle,
    path: DB_PATH,
    message: handle ? null : problem?.message ?? null,
    kind: handle ? null : problem?.kind ?? null,
  };
}

// --- Which sessions count ----------------------------------------------------

// A session is part of the journey once there is something to tell about it: a
// summary, or at least one observation. Tools that claude-mem records from a
// transcript often end without a summary, and would otherwise be missing from
// every count. Both checks are answered from an index, without reading rows.
const HAS_SUMMARY = "EXISTS (SELECT 1 FROM session_summaries ss WHERE ss.memory_session_id = sdk.memory_session_id)";
const HAS_OBSERVATION = "EXISTS (SELECT 1 FROM observations o WHERE o.memory_session_id = sdk.memory_session_id)";
const TOLD = `(${HAS_SUMMARY} OR ${HAS_OBSERVATION})`;

// claude-mem writes started_at_epoch in milliseconds. A tool that writes its
// own rows may use seconds; a value below 1e11 would be a millisecond time
// before 1973, so it is read as seconds.
const STARTED_SQL = "(CASE WHEN sdk.started_at_epoch < 100000000000 THEN sdk.started_at_epoch * 1000 ELSE sdk.started_at_epoch END)";

// --- Noise filters shared by every aggregate -------------------------------

// 1) Agents (config.journey.agents). Empty = every tool claude-mem recorded.
//    `only` narrows one query to a single agent (the History filter).
function agentsClause(only) {
  const shown = shownAgentIds;
  const parts = [];
  const params = [];
  if (shown.length > 0) {
    parts.push(`${AGENT_SQL} IN (${shown.map(() => "?").join(",")})`);
    params.push(...shown);
  }
  if (only) {
    parts.push(`${AGENT_SQL} = ?`);
    params.push(only);
  }
  return { sql: parts.length > 0 ? parts.join(" AND ") : "1=1", params };
}

// 2) Project names the user chose to hide (config.journey.excludedProjectNames).
//    NULL / '' projects stay visible as "General" in the timeline.
//    claude-mem names a worktree or submodule session "parent/name", so hiding
//    "parent" hides those too. substr, not LIKE: names may contain % or _.
function excludedNamesClause() {
  const names = config.journey.excludedProjectNames;
  if (names.length === 0) return { sql: "1=1", params: [] };
  const hidden = names.map(() => "sdk.project = ? OR substr(sdk.project, 1, length(?)) = ?").join(" OR ");
  return {
    sql: `(sdk.project IS NULL OR NOT (${hidden}))`,
    params: names.flatMap((name) => [name, `${name}/`, `${name}/`]),
  };
}

// 3) The dashboard's own generation calls (see src/self-ref.js), whichever
//    tool made them. Recomputed only when sdk_sessions changes (a new row, or
//    a row that got its memory_session_id, which claude-mem fills in later);
//    the scan takes a few ms per 1.5k rows.
let selfRef = { signature: null, ids: [] };
function selfRefSessionIds(handle) {
  const sig = handle.prepare("SELECT COUNT(*) AS n, MAX(id) AS m, COUNT(memory_session_id) AS k FROM sdk_sessions").get();
  const signature = `${sig?.n ?? 0}:${sig?.m ?? 0}:${sig?.k ?? 0}`;
  if (selfRef.signature === signature) return selfRef.ids;
  const rows = handle
    .prepare("SELECT memory_session_id AS id, substr(user_prompt, 1, 20000) AS prompt FROM sdk_sessions WHERE user_prompt IS NOT NULL")
    .all();
  const ids = rows.filter((r) => r.id && isSelfReferentialPrompt(r.prompt)).map((r) => r.id);
  selfRef = { signature, ids };
  return ids;
}

function selfRefClause(handle) {
  const ids = selfRefSessionIds(handle);
  if (ids.length === 0) return { sql: "1=1", params: [] };
  return { sql: `sdk.memory_session_id NOT IN (${ids.map(() => "?").join(",")})`, params: ids };
}

function noiseFilter(handle, { agent = null } = {}) {
  const clauses = [agentsClause(agent), excludedNamesClause(), selfRefClause(handle)];
  return { sql: clauses.map((c) => c.sql).join(" AND "), params: clauses.flatMap((c) => c.params) };
}

export function selfRefSessionCount() {
  const handle = getDb();
  return handle ? selfRefSessionIds(handle).length : 0;
}

// --- Stats -----------------------------------------------------------------

const EMPTY_STATS = { totalSessions: 0, totalObservations: 0, daysTogether: 0, projects: [], firstSessionAt: null, agents: [] };

const isoOrNull = (epoch) => (epoch ? new Date(epoch).toISOString() : null);

// One entry per agent that has at least one told session, busiest first.
function agentStats(handle, noise) {
  const sessionRows = handle
    .prepare(`SELECT ${AGENT_SQL} AS agent, COUNT(DISTINCT sdk.memory_session_id) AS sessions,
                     MIN(${STARTED_SQL}) AS first, MAX(${STARTED_SQL}) AS last
              FROM sdk_sessions sdk WHERE ${noise.sql} AND ${TOLD} GROUP BY 1`)
    .all(...noise.params);
  // Counted per session first (one pass over the index), then joined: several
  // times faster than joining every observation row to its session.
  const observationRows = handle
    .prepare(`SELECT ${AGENT_SQL} AS agent, SUM(counted.n) AS count
              FROM (SELECT memory_session_id, COUNT(*) AS n FROM observations GROUP BY memory_session_id) counted
              JOIN sdk_sessions sdk ON sdk.memory_session_id = counted.memory_session_id
              WHERE ${noise.sql} GROUP BY 1`)
    .all(...noise.params);
  const observations = new Map(observationRows.map((r) => [r.agent, r.count]));
  return sessionRows
    .map((r) => ({
      ...agentInfo(r.agent),
      sessions: r.sessions,
      observations: observations.get(r.agent) ?? 0,
      first: r.first,
      last: r.last,
    }))
    .sort((a, b) => b.sessions - a.sessions || a.label.localeCompare(b.label));
}

function readStats(handle) {
  const noise = noiseFilter(handle);
  const agents = agentStats(handle, noise);
  const projectRows = handle
    .prepare(`SELECT DISTINCT sdk.project AS project FROM sdk_sessions sdk
              WHERE ${noise.sql} AND ${TOLD} AND sdk.project IS NOT NULL AND sdk.project != ''
              ORDER BY sdk.project`)
    .all(...noise.params);

  // A session belongs to one agent, so the totals are the sums of the rows.
  const sum = (key) => agents.reduce((total, a) => total + a[key], 0);
  const starts = agents.map((a) => a.first).filter(Boolean);
  const first = starts.length > 0 ? Math.min(...starts) : null;
  const daysTogether = first ? Math.max(1, Math.ceil((Date.now() - first) / (1000 * 60 * 60 * 24))) : 0;

  return {
    totalSessions: sum("sessions"),
    totalObservations: sum("observations"),
    daysTogether,
    projects: projectRows.map((r) => r.project),
    firstSessionAt: isoOrNull(first),
    agents: agents.map(({ first: firstMs, last: lastMs, ...agent }) => ({ ...agent, firstSessionAt: isoOrNull(firstMs), lastSessionAt: isoOrNull(lastMs) })),
  };
}

// The counts walk every observation row, and the page asks for them with every
// poll (the journey answer lists the agents), so one result is kept this long.
const STATS_TTL_MS = 15 * 1000;
let statsMemo = { at: 0, value: null };

export function getStats() {
  const handle = getDb();
  if (!handle) return EMPTY_STATS;
  const now = Date.now();
  if (!statsMemo.value || now - statsMemo.at >= STATS_TTL_MS) statsMemo = { at: now, value: readStats(handle) };
  return statsMemo.value;
}

// Every agent id on record, before any filter: lets the startup log say when
// config.journey.agents names one that no session is recorded under.
export function recordedAgentIds() {
  const handle = getDb();
  if (!handle) return null;
  return handle.prepare(`SELECT DISTINCT ${AGENT_SQL} AS agent FROM sdk_sessions sdk`).all().map((row) => row.agent);
}

// --- Journey ---------------------------------------------------------------

// The session columns shared by the recent-N timeline and the date-range
// last-week query. Summaries are read afterwards, for the picked sessions only
// (summariesOf): joining them here would sort every summary row on each call.
function sessionSelect(handle) {
  return `
  SELECT
    sdk.memory_session_id,
    sdk.project,
    sdk.custom_title,
    ${STARTED_SQL} AS started_at_epoch,
    ${AGENT_SQL} AS agent,
    ${hasOptional(handle, "observedModel") ? "sdk.observed_model" : "NULL"} AS observed_model
  FROM sdk_sessions sdk
`;
}

export function formatLocalDate(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

// "<synthetic>" is the name Claude Code puts on messages it writes itself, not a model.
function modelId(value) {
  return typeof value === "string" && value.trim() && value !== "<synthetic>" ? value : null;
}

const placeholders = (items) => items.map(() => "?").join(",");

// Most frequent type first: a narrow screen shows only the leading ones.
function observationTypes(handle, sessionIds) {
  const rows = handle
    .prepare(
      `SELECT memory_session_id, type
       FROM observations
       WHERE memory_session_id IN (${placeholders(sessionIds)}) AND type IS NOT NULL
       GROUP BY memory_session_id, type
       ORDER BY memory_session_id, COUNT(*) DESC, type`
    )
    .all(...sessionIds);
  const types = new Map();
  for (const row of rows) types.set(row.memory_session_id, [...(types.get(row.memory_session_id) ?? []), row.type]);
  return types;
}

// For each session: what was asked (the first summary's request and what it
// investigated) and what was done (the latest summary that says so).
function summariesOf(handle, sessionIds) {
  const rows = handle
    .prepare(
      `SELECT memory_session_id, request, investigated, completed
       FROM session_summaries
       WHERE memory_session_id IN (${placeholders(sessionIds)})
       ORDER BY memory_session_id, created_at_epoch ASC`
    )
    .all(...sessionIds);
  const summaries = new Map();
  for (const row of rows) {
    const seen = summaries.get(row.memory_session_id);
    const first = seen ?? { request: row.request, investigated: row.investigated, completed: null };
    summaries.set(row.memory_session_id, row.completed ? { ...first, completed: row.completed } : first);
  }
  return summaries;
}

// What a session without a summary is told by: its first few observation
// titles, in the order they were recorded.
const FALLBACK_TITLES = 4;
function observationTitles(handle, sessionIds) {
  if (sessionIds.length === 0 || !hasOptional(handle, "observationTitle")) return new Map();
  const rows = handle
    .prepare(
      `SELECT memory_session_id, title FROM (
         SELECT memory_session_id, title, id,
                ROW_NUMBER() OVER (PARTITION BY memory_session_id ORDER BY id) AS rn
         FROM observations
         WHERE memory_session_id IN (${placeholders(sessionIds)}) AND title IS NOT NULL AND trim(title) != ''
       ) WHERE rn <= ? ORDER BY memory_session_id, id`
    )
    .all(...sessionIds, FALLBACK_TITLES);
  const titles = new Map();
  for (const row of rows) {
    const existing = titles.get(row.memory_session_id) ?? [];
    const title = row.title.trim();
    if (!existing.includes(title)) titles.set(row.memory_session_id, [...existing, title]);
  }
  return titles;
}

function shapeSessions(handle, sessions) {
  if (sessions.length === 0) return [];

  const ids = sessions.map((s) => s.memory_session_id);
  const summaries = summariesOf(handle, ids);
  const rows = sessions.map((s) => ({ ...s, ...(summaries.get(s.memory_session_id) ?? { request: null, investigated: null, completed: null }) }));
  const types = observationTypes(handle, ids);
  const unsummarized = rows.filter((r) => !r.completed).map((r) => r.memory_session_id);
  const fallback = observationTitles(handle, unsummarized);

  // started_at_epoch is UTC ms; the displayed day is the user's local day.
  return rows.map((r) => {
    const agent = agentInfo(r.agent);
    const observed = fallback.get(r.memory_session_id) ?? [];
    const named = r.custom_title || r.request || r.investigated;
    return {
      id: r.memory_session_id,
      date: r.started_at_epoch ? formatLocalDate(new Date(r.started_at_epoch)) : "unknown",
      startedAt: isoOrNull(r.started_at_epoch),
      project: r.project || "General",
      title: named || observed[0] || "Session",
      description: r.completed || (named ? observed : observed.slice(1)).join(" · "),
      types: types.get(r.memory_session_id) ?? [],
      model: modelId(r.observed_model),
      agent: agent.id,
      agentLabel: agent.label,
      agentColor: agent.color,
      // Marked only where recorded titles stand in for the summary.
      summarized: !!r.completed || (!!named && observed.length === 0),
    };
  });
}

// `agent` (an id from getStats().agents) narrows the timeline to one agent.
export function getJourneyHistory(limit = config.journey.historyLimit, { agent = null } = {}) {
  const handle = getDb();
  if (!handle) return [];

  const noise = noiseFilter(handle, { agent: agent ? agentId(agent) : null });
  // Sessions started in the last 5 minutes usually have nothing to tell yet.
  const recentCutoff = Date.now() - 5 * 60 * 1000;

  const rows = handle
    .prepare(
      `${sessionSelect(handle)}
       WHERE sdk.memory_session_id IS NOT NULL
         AND ${noise.sql}
         AND ${STARTED_SQL} < ?
         AND ${TOLD}
       ORDER BY ${STARTED_SQL} DESC
       LIMIT ?`
    )
    .all(...noise.params, recentCutoff, limit);

  return shapeSessions(handle, rows);
}

// Every told session with startEpoch <= started_at_epoch < endEpoch (UTC ms,
// computed by the caller from local midnights). Decoupled from historyLimit so
// the weekly summary is not truncated when recent days are busy.
export function getSessionsBetween(startEpoch, endEpoch) {
  const handle = getDb();
  if (!handle) return [];

  const noise = noiseFilter(handle);
  const rows = handle
    .prepare(
      `${sessionSelect(handle)}
       WHERE sdk.memory_session_id IS NOT NULL
         AND ${noise.sql}
         AND ${TOLD}
         AND ${STARTED_SQL} >= ? AND ${STARTED_SQL} < ?
       ORDER BY ${STARTED_SQL} DESC`
    )
    .all(...noise.params, startEpoch, endEpoch);

  return shapeSessions(handle, rows);
}
