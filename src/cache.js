import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { config, DATA_DIR } from "./config.js";

export const CACHE_DIR = join(DATA_DIR, "cache");
try { mkdirSync(CACHE_DIR, { recursive: true }); } catch (err) {
  console.warn(`[cache] cannot create ${CACHE_DIR}: ${err.message}`);
}

// Refresh hour (system local time). 5am so the Journey greets the user with a
// freshly generated voice + mood before the day starts.
export const REFRESH_HOUR = 5;

function cachePath(type) {
  return join(CACHE_DIR, `${type}.json`);
}

// Short hash of the settings that shape generated text. A card written under
// other settings may name a project the user has since hidden, the old name
// and role, another narrator, or work by a tool that is no longer shown, so it
// must not be served at all (not even as stale).
const sortedSet = (list) => [...new Set(list)].sort();
const SETTINGS_FINGERPRINT = createHash("sha256")
  .update(JSON.stringify([config.userName, config.role, sortedSet(config.journey.excludedProjectNames), config.generator.cli, sortedSet(config.journey.agents)]))
  .digest("hex")
  .slice(0, 12);

// The emoji map only grows and does not depend on those settings.
const SETTINGS_INDEPENDENT = new Set(["project-emojis"]);

// Entry shape on disk: { content, generatedBy, model, generatedAt, language, settings }
// Older entries carry no language or no settings fingerprint; they are assumed
// to match the current configuration so an upgrade does not regenerate every card.
// Successful results are also kept in memory so a cache dir that cannot be
// written (full disk, permissions) does not turn into endless regeneration.
const memoryEntries = new Map();

function readDiskEntry(type) {
  try {
    const raw = JSON.parse(readFileSync(cachePath(type), "utf-8"));
    if (!raw || typeof raw !== "object" || !("content" in raw)) return null;
    if (!SETTINGS_INDEPENDENT.has(type) && "settings" in raw && raw.settings !== SETTINGS_FINGERPRINT) return null;
    return "language" in raw ? raw : { ...raw, language: config.language };
  } catch (err) {
    if (err?.code !== "ENOENT") console.warn(`[cache] ${type}: unreadable (${err.message}), treating as miss`);
    return null;
  }
}

function generatedMs(entry) {
  const ms = new Date(entry.generatedAt ?? 0).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

// The newer of disk and memory: when a write fails, the old file stays on disk
// and must not hide the result that was just generated.
export function readEntry(type) {
  const disk = readDiskEntry(type);
  const memory = memoryEntries.get(type) ?? null;
  if (!disk || !memory) return disk ?? memory;
  return generatedMs(memory) > generatedMs(disk) ? memory : disk;
}

export function writeEntry(type, content, { generatedBy = null, model = null, extra = {} } = {}) {
  const entry = {
    content,
    generatedBy,
    model,
    generatedAt: new Date().toISOString(),
    language: config.language,
    ...(SETTINGS_INDEPENDENT.has(type) ? {} : { settings: SETTINGS_FINGERPRINT }),
    ...extra,
  };
  memoryEntries.set(type, entry);
  const target = cachePath(type);
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(entry), "utf-8");
    renameSync(tmp, target);
  } catch (err) {
    console.warn(`[cache] ${type}: write failed (${err.code ?? err.message}) — result is kept in memory until the server restarts`);
    try { unlinkSync(tmp); } catch { /* nothing to clean */ }
  }
  return entry;
}

// Most recent REFRESH_HOUR boundary at or before `now` (local time).
export function lastDailyBoundary(now = new Date()) {
  const b = new Date(now);
  b.setHours(REFRESH_HOUR, 0, 0, 0);
  if (b > now) b.setDate(b.getDate() - 1);
  return b;
}

// Most recent weekStartDay @ REFRESH_HOUR boundary at or before `now`.
export function lastWeeklyBoundary(now = new Date()) {
  const weekDay = config.journey.weekStartDay;
  const b = lastDailyBoundary(now);
  const diff = (b.getDay() - weekDay + 7) % 7;
  b.setDate(b.getDate() - diff);
  return b;
}

// Freshness is decided by boundary, not by file age, so a laptop asleep at
// 05:00 still refreshes on the next page load, and nothing has to delete
// cache files (a stale entry stays available as a fallback).
export function isFresh(entry, cadence, now = new Date()) {
  if (!entry?.generatedAt) return false;
  if ((entry.language ?? null) !== config.language) return false;
  const at = new Date(entry.generatedAt);
  if (Number.isNaN(at.getTime())) return false;
  if (cadence === "forever") return true;
  const boundary = cadence === "weekly" ? lastWeeklyBoundary(now) : lastDailyBoundary(now);
  return at >= boundary;
}

// One generation per type at a time. Concurrent callers (30s poll, several
// tabs, meta refresh) share the same promise instead of spawning more CLIs.
const inflight = new Map();
export function dedupe(type, fn) {
  const existing = inflight.get(type);
  if (existing) return existing;
  const p = Promise.resolve().then(fn).finally(() => inflight.delete(type));
  inflight.set(type, p);
  return p;
}
export function isInflight(type) {
  return inflight.has(type);
}

// After a failure, do not retry the same type before `until`. Backoff doubles
// per consecutive failure: 5m, 10m, 20m, 40m, 60m (cap).
const failures = new Map();
const BACKOFF_BASE_MS = 5 * 60 * 1000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;

export function recordFailure(type, failure) {
  const prev = failures.get(type);
  const count = (prev?.count ?? 0) + 1;
  const wait = Math.min(BACKOFF_BASE_MS * 2 ** (count - 1), BACKOFF_MAX_MS);
  const until = Date.now() + wait;
  const next = { count, until, retryAt: new Date(until).toISOString(), reason: failure.reason, message: failure.message, at: new Date().toISOString() };
  failures.set(type, next);
  return next;
}

export function clearFailure(type) {
  failures.delete(type);
}

export function pendingFailure(type) {
  const f = failures.get(type);
  if (!f) return null;
  if (f.until <= Date.now()) return null;
  return f;
}
