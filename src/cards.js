import { config } from "./config.js";
import { t, interpolate } from "./i18n.js";
import { getSessionsBetween, formatLocalDate } from "./db.js";
import { callGenerator, generator } from "./generator/index.js";
import { truncateText, sanitizeSurrogates } from "./text.js";
import {
  readEntry, writeEntry, isFresh, dedupe, isInflight,
  recordFailure, clearFailure, pendingFailure, lastWeeklyBoundary,
} from "./cache.js";

const DEFAULT_ACCENT = "#419BFF";
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
// Journey entries given to the card prompts; independent of
// config.journey.historyLimit, which only sets how many the page shows.
export const TASK_LOG_ENTRIES = 24;
const DESCRIPTION_MAX_CHARS = 400;

// --- Structured output schemas ----------------------------------------------
// Enforced by the CLI when it can (Claude Code's --json-schema); otherwise the
// object is read out of the answer and checked by each card's validate().

const STR = { type: "string" };
const SCHEMAS = {
  profile: {
    type: "object",
    properties: { traits: { type: "array", items: { type: "object", properties: { icon: STR, title: STR, desc: STR }, required: ["icon", "title", "desc"] } } },
    required: ["traits"],
  },
  relationship: {
    type: "object",
    properties: { userToAi: STR, aiToUser: STR, bond: STR, keywords: { type: "array", items: STR } },
    required: ["userToAi", "aiToUser", "bond", "keywords"],
  },
  philosophy: { type: "object", properties: { quote: STR, explanation: STR }, required: ["quote", "explanation"] },
  mood: { type: "object", properties: { mood: STR, emoji: STR, note: STR, adjustment: STR }, required: ["mood", "emoji", "note", "adjustment"] },
  avatarDecor: { type: "object", properties: { decorEmojis: { type: "array", items: STR } }, required: ["decorEmojis"] },
  accentColor: { type: "object", properties: { accentColor: STR, reason: STR }, required: ["accentColor"] },
  projectEmojis: {
    type: "object",
    properties: { emojis: { type: "array", items: { type: "object", properties: { project: STR, emoji: STR }, required: ["project", "emoji"] } } },
    required: ["emojis"],
  },
};

// --- Shared generation flow ------------------------------------------------

// Per-call token usage as the adapter reports it, for the startup/operations log
// (README's cost estimate is derived from these lines).
function usageSummary(usage) {
  if (!usage) return "";
  const k = (n) => `${(n / 1000).toFixed(1)}k`;
  return ` (tokens in ${k(usage.input ?? 0)}, out ${k(usage.output ?? 0)})`;
}

function present(entry, extra = {}) {
  return {
    content: entry.content,
    generatedBy: entry.generatedBy ?? null,
    model: entry.model ?? null,
    generatedAt: entry.generatedAt ?? null,
    cached: true,
    ...extra,
  };
}

// Normalizes a generate() result's error into { reason, message, at } | null.
function errorOf(res) {
  if (res.error === true) return { reason: res.reason, message: res.message, at: res.at ?? null };
  return res.error ?? null;
}

function failureResponse(failure, entry) {
  const error = { reason: failure.reason, message: failure.message, at: failure.at ?? null, retryAt: failure.retryAt ?? null };
  if (entry) return present(entry, { stale: true, error });
  return { error: true, ...error, message: failure.message || t.ui.errorCli };
}

// Cards that need the claude-mem DB are not generated while it is missing:
// they would be built from zero sessions and cached as if true.
export function dbUnavailableResponse(type, { message, kind }) {
  const entry = readEntry(type);
  const error = { reason: "db", kind: kind ?? null, message: message || "claude-mem database unavailable", at: new Date().toISOString(), retryAt: null };
  if (entry) return present(entry, { stale: true, error });
  return { error: true, ...error };
}

// Same idea for a DB that opens but holds no session to tell about yet (one
// with a summary or an observation, among those the page shows).
// Never cached, so the cards appear as soon as the first session does.
const NO_SESSIONS = { empty: true, reason: "no_sessions" };
const noSessions = (stats) => (stats.totalSessions > 0 ? null : NO_SESSIONS);
// Cards whose prompt quotes the task log also wait for the first session to
// show up there. The history leaves out a session's first minutes, and a card
// written from an empty log would stay for a day or a week.
const nothingToTell = (stats, taskLog) => noSessions(stats) ?? (taskLog ? null : NO_SESSIONS);

// Runs a DB aggregate on first use and at most once per card request.
function once(read) {
  let result = null;
  return () => {
    result ??= { value: read() };
    return result.value;
  };
}

/**
 * Cache -> prompt -> generator CLI -> validate -> cache. One generation per type at a
 * time; failures back off; a stale entry is served (marked stale) while a new
 * one is pending or after a failure.
 *   cadence   : "daily" | "weekly" | "forever"
 *   fresh     : optional (entry) => boolean overriding cadence
 *   empty     : optional () => response | null; a response means there is
 *               nothing to generate from, and it is returned uncached
 *   wait      : true = await generation; false = kick off and return immediately
 */
async function generate(type, { cadence, fresh, empty, buildPrompt, schema = null, models, validate, transform, wait = true }) {
  const entry = readEntry(type);
  const entryFresh = entry && (fresh ? fresh(entry) : isFresh(entry, cadence));
  if (entryFresh) return present(entry);

  const failure = pendingFailure(type);
  if (failure) return failureResponse(failure, entry);

  const pendingResponse = entry ? present(entry, { stale: true, pending: true }) : { pending: true };
  // dedupe() hands back the running generation; its callback is not used here.
  if (isInflight(type)) return wait ? dedupe(type) : pendingResponse;

  // Only now is the DB read (empty() and buildPrompt()). A query error here
  // reaches the route as a 500 instead of being recorded as a generation failure.
  const emptyResponse = empty?.();
  if (emptyResponse) return emptyResponse;
  const prompt = buildPrompt();

  const generation = dedupe(type, async () => {
    let res;
    try {
      res = await callGenerator(prompt, { schema, models });
    } catch (err) {
      res = { ok: false, reason: "other", message: err.message };
    }
    if (res.ok) {
      const content = transform ? transform(res.content) : res.content;
      if (!validate || validate(content)) {
        clearFailure(type);
        const written = writeEntry(type, content, { generatedBy: res.generatedBy, model: res.model });
        console.log(`[cards] ${type}: generated by ${res.model ?? res.generatedBy}${usageSummary(res.usage)}`);
        return present(written, { cached: false });
      }
      res = { ok: false, reason: "format", message: `unexpected ${type} shape from ${res.generatedBy}` };
      console.warn(`[cards] ${type}: ${res.message}`);
    }
    return failureResponse(recordFailure(type, res), entry);
  });

  return wait ? generation : pendingResponse;
}

// --- Prompt helpers --------------------------------------------------------

function projectList(stats) {
  const projects = (stats.projects ?? []).filter((p) => p && p !== "General");
  return projects.length > 0 ? projects.join(", ") : t.prompts.noProjects;
}

// The N most recent journey entries rather than a fixed time window — the
// user's activity rhythm is uneven, and "today's mood" reads strange when the
// Journey says "no recent work" just because nothing was merged in 24h.
function recentTaskLog(history, limit = TASK_LOG_ENTRIES) {
  const entries = history.slice(0, limit);
  const tagged = needsAgentTags(entries);
  return entries
    .map((h) => {
      const desc = h.description ? ` — ${truncateText(h.description, DESCRIPTION_MAX_CHARS)}` : "";
      const agent = tagged ? ` · ${h.agentLabel}` : "";
      return sanitizeSurrogates(`- [${h.date} · ${h.project}${agent}] ${truncateText(h.title, 200)}${desc}`);
    })
    .join("\n");
}

// Lines name their agent only when the list is not the narrator's own work
// alone, so a single-agent journey reads exactly as it always did.
function needsAgentTags(sessions) {
  return sessions.some((h) => h.agent !== generator.agentId);
}

// One sentence telling the narrator which tools the journey was recorded
// with, and that only its own lines are its own work. Empty when the journey
// is the narrator's alone.
function agentsNote(agents) {
  const list = agents ?? [];
  if (list.length === 0 || list.every((a) => a.id === generator.agentId)) return "";
  const agentList = list.map((a) => interpolate(t.promptParts.agentEntry, { agent: a.label, sessions: a.sessions })).join(", ");
  return onOwnLine(interpolate(t.promptParts.agentsNote, { aiName: generator.name, userName: config.userName, agentList }));
}

// The templates carry {{agentsNote}} at the end of a line, so the note takes a
// line of its own and an empty one leaves the prompt as it was.
const onOwnLine = (note) => (note ? `\n${note}` : "");

function baseVars(stats) {
  return {
    aiName: generator.name,
    agentsNote: agentsNote(stats.agents),
    userName: config.userName,
    role: config.role,
    daysTogether: stats.daysTogether,
    totalSessions: stats.totalSessions,
    totalObservations: stats.totalObservations,
  };
}

// --- Profile: "Through My Eyes" (weekly) ------------------------------------

export function getProfile(readStats, readHistory, { wait = true } = {}) {
  const stats = once(readStats);
  const taskLog = once(() => recentTaskLog(readHistory()));
  return generate("profile", {
    cadence: "weekly", wait,
    schema: SCHEMAS.profile,
    empty: () => nothingToTell(stats(), taskLog()),
    buildPrompt: () => interpolate(t.prompts.profile, {
      ...baseVars(stats()),
      projectList: projectList(stats()),
      taskLog: taskLog(),
    }),
    transform: (c) => c.traits,
    validate: (traits) => Array.isArray(traits) && traits.length >= 3 && traits.every((x) => x && filled(x.title) && filled(x.desc)),
  });
}

// A CLI without a schema flag can answer with other key names; a card with an
// empty slot would otherwise be cached until the next boundary.
const filled = (value) => typeof value === "string" && value.trim().length > 0;

// --- Relationship: "<AI> With Me" (weekly) ----------------------------------

export function getRelationship(readStats, readHistory, { wait = true } = {}) {
  const stats = once(readStats);
  const taskLog = once(() => recentTaskLog(readHistory()));
  return generate("relationship", {
    cadence: "weekly", wait,
    schema: SCHEMAS.relationship,
    empty: () => nothingToTell(stats(), taskLog()),
    buildPrompt: () => interpolate(t.prompts.relationship, {
      ...baseVars(stats()),
      projectList: projectList(stats()),
      taskLog: taskLog(),
    }),
    validate: (c) => c && filled(c.bond) && filled(c.userToAi) && filled(c.aiToUser) && Array.isArray(c.keywords),
  });
}

// --- Philosophy: "Our Philosophy" (weekly) ----------------------------------

export function getPhilosophy(readStats, { wait = true } = {}) {
  const stats = once(readStats);
  return generate("philosophy", {
    cadence: "weekly", wait,
    schema: SCHEMAS.philosophy,
    empty: () => noSessions(stats()),
    buildPrompt: () => interpolate(t.prompts.philosophy, { ...baseVars(stats()), projectList: projectList(stats()) }),
    validate: (c) => c && typeof c.quote === "string" && c.quote.length > 0,
  });
}

// --- Voice: footer message (daily, plain text) ------------------------------

export function getVoice(readStats, readHistory, { wait = true } = {}) {
  const stats = once(readStats);
  const taskLog = once(() => recentTaskLog(readHistory()));
  return generate("voice", {
    cadence: "daily", wait,
    empty: () => nothingToTell(stats(), taskLog()),
    buildPrompt: () => interpolate(t.prompts.voice, {
      ...baseVars(stats()),
      taskLog: taskLog(),
    }),
    validate: (text) => typeof text === "string" && text.length > 10,
  });
}

// --- Mood: "<AI> Today" (daily) --------------------------------------------

// `empty` makes the page ask again, so the note gives way to a real mood once
// there is work to read.
function quietMood() {
  return {
    empty: true,
    content: { mood: null, emoji: "🌙", note: t.ui.moodEmpty, adjustment: null },
    generatedBy: null, model: null, generatedAt: new Date().toISOString(), cached: false,
  };
}

export function getMood(readStats, readHistory, { wait = true } = {}) {
  const stats = once(readStats);
  const taskLog = once(() => recentTaskLog(readHistory()));
  return generate("mood", {
    cadence: "daily", wait,
    schema: SCHEMAS.mood,
    empty: () => (taskLog() ? null : quietMood()),
    buildPrompt: () => interpolate(t.prompts.mood, { ...baseVars(stats()), taskLog: taskLog() }),
    validate: (c) => c && typeof c.note === "string" && c.note.length > 0,
  });
}

// --- Avatar decor: decorative emojis (weekly) -------------------------------

export function getAvatarDecor({ wait = true } = {}) {
  return generate("avatar-decor", {
    cadence: "weekly", wait,
    schema: SCHEMAS.avatarDecor,
    buildPrompt: () => interpolate(t.prompts.avatarDecor, { userName: config.userName, role: config.role }),
    validate: (c) => Array.isArray(c?.decorEmojis) && c.decorEmojis.length >= 4,
  });
}

// --- Accent color: config wins, else the generator suggests one (weekly) ----

// The page draws text in the accent color on this card background, so a dark
// suggestion is lightened to a visible one instead of being rejected.
const CARD_BACKGROUND = "#111827";
const MIN_ACCENT_CONTRAST = 3;
const LIGHTEN_STEP = 0.02;

const channelsOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// WCAG 2 relative luminance and contrast ratio.
function luminance(hex) {
  const [r, g, b] = channelsOf(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mixWithWhite(hex, ratio) {
  return `#${channelsOf(hex).map((c) => Math.round(c + (255 - c) * ratio).toString(16).padStart(2, "0")).join("")}`;
}

function readableAccent(hex) {
  const steps = Array.from({ length: Math.ceil(1 / LIGHTEN_STEP) + 1 }, (_, i) => Math.min(1, i * LIGHTEN_STEP));
  const ratio = steps.find((r) => contrast(mixWithWhite(hex, r), CARD_BACKGROUND) >= MIN_ACCENT_CONTRAST) ?? 1;
  return ratio === 0 ? hex : mixWithWhite(hex, ratio);
}

export async function getAccentColor({ wait = true } = {}) {
  if (config.accentColor) return { accentColor: config.accentColor, source: "config" };

  const res = await generate("accent-color", {
    cadence: "weekly", wait,
    schema: SCHEMAS.accentColor,
    buildPrompt: () => interpolate(t.prompts.accentColor, { userName: config.userName, role: config.role }),
    validate: (c) => typeof c?.accentColor === "string" && HEX_COLOR.test(c.accentColor),
  });
  if (res.content?.accentColor) {
    return { accentColor: readableAccent(res.content.accentColor), reason: res.content.reason ?? null, source: "generated", generatedBy: res.generatedBy, model: res.model, generatedAt: res.generatedAt, cached: res.cached, stale: res.stale ?? false, pending: res.pending ?? false, error: errorOf(res) };
  }
  return { accentColor: DEFAULT_ACCENT, source: "default", pending: res.pending ?? false, error: errorOf(res) };
}

// --- Weekly summary: last week's recap (keyed by week range) ----------------

function getLastWeekRange(now = new Date()) {
  const weekDay = config.journey.weekStartDay;
  const diff = (now.getDay() - weekDay + 7) % 7;
  const weekStart = new Date(now);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - diff - 7);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7); // exclusive
  const lastDay = new Date(weekEnd);
  lastDay.setDate(lastDay.getDate() - 1);
  return {
    startDate: formatLocalDate(weekStart),
    endDate: formatLocalDate(lastDay),
    startEpoch: weekStart.getTime(),
    endEpoch: weekEnd.getTime(),
  };
}

// Total size limit for the weekly prompt. A normal week is far below it; a very
// busy one would otherwise grow past the model's context and fail every retry.
const WEEKLY_PROMPT_MAX_CHARS = 60000;
const WEEKLY_DESCRIPTION_STEPS = [DESCRIPTION_MAX_CHARS, 200, 100];
const OMISSION_NOTE_CHARS = 100;

function weeklyLines(sessions, descriptionMax) {
  const tagged = needsAgentTags(sessions);
  return sessions.map((h) => {
    // The tool goes before the project, not after: the summary is asked to
    // write each project name in bold exactly as given.
    const agent = tagged ? `[${h.agentLabel}] ` : "";
    const desc = h.description ? ` (${truncateText(h.description, descriptionMax)})` : "";
    return sanitizeSurrogates(`${agent}${h.project}: ${truncateText(h.title, 200)}${desc}`);
  });
}

// Shortens descriptions first, then drops the oldest sessions (the list is
// newest first) and says how many, so the summary does not pass for complete.
function weeklyWorkLog(sessions, maxChars) {
  for (const descriptionMax of WEEKLY_DESCRIPTION_STEPS) {
    const log = weeklyLines(sessions, descriptionMax).join("\n");
    if (log.length <= maxChars) return log;
  }
  const lines = weeklyLines(sessions, WEEKLY_DESCRIPTION_STEPS.at(-1));
  let used = OMISSION_NOTE_CHARS;
  const cut = lines.findIndex((line) => (used += line.length + 1) > maxChars);
  return [...lines.slice(0, cut), `(${lines.length - cut} older sessions of this week omitted for length)`].join("\n");
}

export async function getWeeklySummary({ wait = true } = {}) {
  const range = getLastWeekRange();
  const lastWeek = getSessionsBetween(range.startEpoch, range.endEpoch);
  const projects = [...new Set(lastWeek.map((h) => h.project))];
  const base = { startDate: range.startDate, endDate: range.endDate, sessionCount: lastWeek.length, projects };

  if (lastWeek.length === 0) return { ...base, text: null };

  const res = await generate("weekly-summary", {
    wait,
    // Fresh when it describes the current "last week" and was written after
    // the weekly refresh boundary (a summary made between midnight and 05:00
    // on the first day is redone once, like the old weekly cron did).
    fresh: (entry) => entry.content?.startDate === range.startDate
      && entry.language === config.language
      && new Date(entry.generatedAt ?? 0) >= lastWeeklyBoundary(),
    buildPrompt: () => {
      const note = onOwnLine(needsAgentTags(lastWeek) ? interpolate(t.promptParts.weeklyAgentsNote, { aiName: generator.name }) : "");
      const head = interpolate(t.prompts.weeklySummary, { startDate: range.startDate, endDate: range.endDate, agentsNote: note }) + "\n";
      return head + weeklyWorkLog(lastWeek, WEEKLY_PROMPT_MAX_CHARS - head.length);
    },
    transform: (text) => ({ text, startDate: range.startDate, endDate: range.endDate }),
    validate: (c) => typeof c?.text === "string" && c.text.length > 10,
  });

  if (res.content?.text) {
    // A previous week's summary may be served while the new one is pending or
    // after a failure; the UI shows it with its own range and a stale badge.
    return {
      ...base,
      text: res.content.text,
      summaryStartDate: res.content.startDate,
      summaryEndDate: res.content.endDate,
      generatedBy: res.generatedBy, model: res.model, generatedAt: res.generatedAt,
      cached: res.cached, stale: res.stale ?? res.content.startDate !== range.startDate, pending: res.pending ?? false, error: errorOf(res),
    };
  }
  return { ...base, text: null, pending: res.pending ?? false, error: errorOf(res) };
}

// --- Project emojis: incremental map, never expires -------------------------

const EMOJI_RETRY_MS = 24 * 60 * 60 * 1000;
const emojiAttempts = new Map(); // project -> epoch ms of last attempt

function emojiModels() {
  // Trivial classification: try the generator's lighter model first, but only
  // when the user configured it (a single-model list must stay single-model).
  const models = config.generator.modelPriority;
  const light = generator.lightModel;
  return light && models.includes(light) ? [light, ...models.filter((m) => m !== light)] : models;
}

export async function getProjectEmojis(projectNames, { wait = false } = {}) {
  const existing = readEntry("project-emojis")?.content ?? {};
  const now = Date.now();
  const missing = [...new Set(projectNames)].filter(
    (n) => n && n !== "General" && !existing[n] && (now - (emojiAttempts.get(n) ?? 0)) > EMOJI_RETRY_MS
  );
  if (missing.length === 0) return existing;

  const task = () => dedupe("project-emojis", async () => {
    for (const n of missing) emojiAttempts.set(n, Date.now());
    const prompt = interpolate(t.prompts.projectEmojis, { projects: missing.join(", ") });
    const res = await callGenerator(prompt, { schema: SCHEMAS.projectEmojis, models: emojiModels() });
    if (!res.ok) return existing;
    const latest = readEntry("project-emojis")?.content ?? {};
    const additions = Object.fromEntries(
      (Array.isArray(res.content?.emojis) ? res.content.emojis : [])
        .filter((e) => e && missing.includes(e.project) && typeof e.emoji === "string" && e.emoji.trim())
        .map((e) => [e.project, e.emoji.trim()])
    );
    const merged = { ...latest, ...additions };
    writeEntry("project-emojis", merged, { generatedBy: res.generatedBy, model: res.model });
    console.log(`[cards] project-emojis: +${Object.keys(additions).length} by ${res.model ?? res.generatedBy}${usageSummary(res.usage)}`);
    return merged;
  });

  if (wait) return task();
  // Not awaited: a failure here must end in the log, not as an unhandled rejection.
  if (!isInflight("project-emojis")) task().catch((err) => console.warn(`[cards] project-emojis: ${err?.message ?? err}`));
  return existing;
}
