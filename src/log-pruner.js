import { readdirSync, statSync, truncateSync, unlinkSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { REFRESH_HOUR, lastWeeklyBoundary } from "./cache.js";
import { claudeMemDataDir } from "./claude-mem-settings.js";

const CLAUDE_MEM_LOGS_DIR = join(claudeMemDataDir(), "logs");
const LOG_PATTERN = /^claude-mem-(\d{4}-\d{2}-\d{2})\.log$/;

const PROJECT_LOGS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "logs");
const PROJECT_LOG_PATTERN = /\.log$/;
const ROTATION_MARKER = join(PROJECT_LOGS_DIR, ".last-rotation.json");
const CHECK_INTERVAL_MS = 60 * 60 * 1000;

// Most recent 1st-of-the-month @ REFRESH_HOUR at or before `now` (local time).
export function lastMonthlyBoundary(now = new Date()) {
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1, REFRESH_HOUR);
  return thisMonth <= now ? thisMonth : new Date(now.getFullYear(), now.getMonth() - 1, 1, REFRESH_HOUR);
}

// Due when the last run is older than the most recent boundary, the same rule
// cache.js uses for cards. A timer set for the exact minute is skipped when the
// machine sleeps through it; an hourly look at the boundary catches up on wake.
// The last run is held in memory, so a marker file that cannot be written does
// not turn into a run every hour.
export function createBoundaryCheck({ lastRunAt, boundary, run }) {
  let last = lastRunAt;
  return (now = new Date()) => {
    if (last >= boundary(now).getTime()) return false;
    last = now.getTime();
    run();
    return true;
  };
}

export function pruneOldLogs({ dir, maxAgeDays, pattern = LOG_PATTERN }) {
  const days = Number(maxAgeDays);
  if (!Number.isFinite(days) || days <= 0) {
    return { deleted: [], bytesFreed: 0, skipped: [] };
  }

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  cutoff.setHours(0, 0, 0, 0);

  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return { deleted: [], bytesFreed: 0, skipped: [`dir_error: ${err.code}`] };
  }

  return entries.reduce((acc, entry) => {
    if (entry.isSymbolicLink() || !entry.isFile()) return acc;
    const match = entry.name.match(pattern);
    if (!match) return acc;

    const fileDate = new Date(match[1] + "T00:00:00");
    if (Number.isNaN(fileDate.getTime())) {
      return { ...acc, skipped: [...acc.skipped, `${entry.name}: invalid date`] };
    }
    if (fileDate >= cutoff) return acc;

    const filePath = join(dir, entry.name);
    try {
      const size = statSync(filePath).size;
      unlinkSync(filePath);
      return { ...acc, deleted: [...acc.deleted, entry.name], bytesFreed: acc.bytesFreed + size };
    } catch (err) {
      return { ...acc, skipped: [...acc.skipped, `${entry.name}: ${err.code}`] };
    }
  }, { deleted: [], bytesFreed: 0, skipped: [] });
}

function runPrune({ prefix = "" } = {}) {
  const result = pruneOldLogs({
    dir: CLAUDE_MEM_LOGS_DIR,
    maxAgeDays: config.claudeMem.logPruner.retentionDays,
  });

  if (result.deleted.length > 0) {
    const mb = (result.bytesFreed / (1024 * 1024)).toFixed(1);
    console.log(`${prefix}[log-pruner] Deleted ${result.deleted.length} old logs (${mb} MB freed)`);
  } else {
    console.log(`${prefix}[log-pruner] No logs to prune`);
  }

  if (result.skipped.length > 0) {
    console.warn(`${prefix}[log-pruner] Skipped: ${result.skipped.join(", ")}`);
  }
}

export function registerLogPrunerJobs() {
  const { enabled, retentionDays } = config.claudeMem.logPruner;

  if (!enabled) {
    console.log(`  [log-pruner] Disabled (opt-in via config)`);
    return;
  }

  const weekDay = config.journey.weekStartDay;

  console.log(`  [log-pruner] Enabled (retention=${retentionDays}d, weekly on day ${weekDay} after ${REFRESH_HOUR}:00, dir=${CLAUDE_MEM_LOGS_DIR})`);
  console.log(`  [log-pruner] Running startup sweep...`);
  runPrune({ prefix: "  " });

  const check = createBoundaryCheck({
    lastRunAt: Date.now(),
    boundary: lastWeeklyBoundary,
    run: () => {
      console.log(`[${new Date().toISOString()}] log-pruner weekly sweep`);
      runPrune();
    },
  });
  setInterval(() => check(), CHECK_INTERVAL_MS);
}

// Project's own logs/ directory (LaunchAgent stdout/stderr append targets).
// LaunchAgent holds the fd open, so truncate-in-place is safer than rename
// — rename would orphan launchd's fd and silently drop new lines.
function truncateProjectLogs() {
  let entries;
  try {
    entries = readdirSync(PROJECT_LOGS_DIR, { withFileTypes: true });
  } catch (err) {
    return { truncated: [], bytesFreed: 0, skipped: [`dir_error: ${err.code}`] };
  }

  return entries.reduce((acc, entry) => {
    if (entry.isSymbolicLink() || !entry.isFile()) return acc;
    if (!PROJECT_LOG_PATTERN.test(entry.name)) return acc;

    const filePath = join(PROJECT_LOGS_DIR, entry.name);
    try {
      const size = statSync(filePath).size;
      if (size === 0) return acc;
      truncateSync(filePath, 0);
      return { ...acc, truncated: [...acc.truncated, entry.name], bytesFreed: acc.bytesFreed + size };
    } catch (err) {
      return { ...acc, skipped: [...acc.skipped, `${entry.name}: ${err.code}`] };
    }
  }, { truncated: [], bytesFreed: 0, skipped: [] });
}

// The startup catch-up used to look at stdout.log's mtime, but the startup
// banner is written to that file moments earlier, so it never qualified.
// A marker file records when the last rotation actually happened.
function readLastRotation() {
  try {
    const at = JSON.parse(readFileSync(ROTATION_MARKER, "utf-8"))?.at;
    const t = new Date(at).getTime();
    return Number.isNaN(t) ? null : t;
  } catch {
    return null;
  }
}

function writeLastRotation() {
  try { writeFileSync(ROTATION_MARKER, JSON.stringify({ at: new Date().toISOString() }) + "\n"); } catch { /* best effort */ }
}

function runRotation({ prefix = "" } = {}) {
  const result = truncateProjectLogs();
  writeLastRotation();

  if (result.truncated.length > 0) {
    const mb = (result.bytesFreed / (1024 * 1024)).toFixed(1);
    console.log(`${prefix}[log-rotation] Truncated ${result.truncated.length} log(s) (${mb} MB freed)`);
  } else {
    console.log(`${prefix}[log-rotation] No logs to truncate`);
  }

  if (result.skipped.length > 0) {
    console.warn(`${prefix}[log-rotation] Skipped: ${result.skipped.join(", ")}`);
  }
}

export function registerProjectLogRotation() {
  if (!config.logs.monthlyTruncate) {
    console.log(`  [log-rotation] Disabled (opt-in via config)`);
    return;
  }

  console.log(`  [log-rotation] Enabled (monthly truncate, on the 1st after ${REFRESH_HOUR}:00)`);
  const last = readLastRotation();
  if (last === null) {
    console.log(`  [log-rotation] No rotation marker yet; first truncate after the next 1st of the month`);
    writeLastRotation();
  }

  const check = createBoundaryCheck({
    lastRunAt: last ?? Date.now(),
    boundary: lastMonthlyBoundary,
    run: () => {
      console.log(`[${new Date().toISOString()}] monthly project log truncate`);
      runRotation();
    },
  });
  // A 1st that passed while the server was down is caught up right away.
  if (!check() && last !== null) {
    console.log(`  [log-rotation] Last rotation ${new Date(last).toISOString()}; next after the 1st`);
  }
  setInterval(() => check(), CHECK_INTERVAL_MS);
}
