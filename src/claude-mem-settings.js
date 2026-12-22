import { readFileSync, writeFileSync, renameSync, unlinkSync, realpathSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { config } from "./config.js";

// Same path rules as claude-mem (checked against 17.18.1). The data directory
// is CLAUDE_MEM_DATA_DIR from the environment, then from the settings.json in
// the default ~/.claude-mem, then ~/.claude-mem itself. DB, logs and the
// settings.json claude-mem really uses all live in that directory, so once it
// is moved the default settings.json only says where to look.
// config.json's claudeMem.dataDir goes before all of them, for a data
// directory this app should read whatever claude-mem itself is pointed at.
const CLAUDE_MEM_HOME = join(homedir(), ".claude-mem");

function readSettingsDocument(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8").replace(/^\uFEFF/, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// CLAUDE_MEM_* keys sit at the top level, or under "env" in older files;
// claude-mem ignores the top-level ones in that case.
function isNested(document) {
  const env = document.env;
  return !!env && typeof env === "object" && !Array.isArray(env)
    && Object.keys(env).some((key) => key.startsWith("CLAUDE_MEM_"));
}

function settingsOf(document) {
  return isNested(document) ? document.env : document;
}

function withUpdates(document, updates) {
  return isNested(document)
    ? { ...document, env: { ...document.env, ...updates } }
    : { ...document, ...updates };
}

// Same expansion claude-mem applies to its own paths ("~" and "~/...").
function expandHome(p) {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

export function claudeMemDataDir() {
  if (config.claudeMem.dataDir) return config.claudeMem.dataDir;
  const fromEnv = process.env.CLAUDE_MEM_DATA_DIR;
  if (fromEnv) return expandHome(fromEnv);
  const document = readSettingsDocument(join(CLAUDE_MEM_HOME, "settings.json"));
  const fromFile = document ? settingsOf(document).CLAUDE_MEM_DATA_DIR : null;
  if (typeof fromFile === "string" && fromFile) return expandHome(fromFile);
  return CLAUDE_MEM_HOME;
}

export const CLAUDE_MEM_SETTINGS = join(claudeMemDataDir(), "settings.json");

function writeClaudeMemSettings(settings) {
  // Write next to the real file (settings.json may be a dotfiles symlink) and
  // rename over the real target, so the link itself is never replaced.
  let target = CLAUDE_MEM_SETTINGS;
  try { target = realpathSync(CLAUDE_MEM_SETTINGS); } catch { /* keep the path as given */ }
  const tmp = join(dirname(target), `.${basename(target)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, target);
    return true;
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* nothing to clean */ }
    console.warn(`[claude-mem] settings.json write failed: ${err.message}`);
    return false;
  }
}

const GLOB_CHARS = /[*?]/;

// claude-mem matches CLAUDE_MEM_EXCLUDED_PROJECTS patterns against the whole
// cwd with ^...$ anchors, so "~/private" excludes only sessions opened in that
// exact directory; "~/private/**" excludes it and everything below. A plain
// path in config.json is expanded to both forms so subdirectories (nested
// repos, worktrees) are excluded as the user expects.
export function normalizeExcludedProjects(entries) {
  const out = [];
  for (const raw of entries) {
    const entry = raw.trim().replace(/\/+$/, "");
    if (!entry) continue;
    const forms = GLOB_CHARS.test(entry) ? [entry] : [entry, `${entry}/**`];
    for (const f of forms) if (!out.includes(f)) out.push(f);
  }
  return out;
}

/**
 * One read-modify-write of claude-mem's settings.json:
 *  - disableReadCache=true  -> CLAUDE_MEM_FILE_READ_GATE_ENABLED="false"
 *    (the upstream toggle for the "File unchanged since last read" gate;
 *    we no longer patch the plugin's hooks.json)
 *  - excludedProjects (only when the key is present in config.json)
 *    -> CLAUDE_MEM_EXCLUDED_PROJECTS, glob-normalized
 * Returns { changed, messages } for the startup log. Never logs path values.
 */
export function syncClaudeMemSettings({ disableReadCache = false, excludedProjects = null } = {}) {
  const messages = [];
  const document = readSettingsDocument(CLAUDE_MEM_SETTINGS);
  if (!document) {
    return { changed: false, messages: [`${CLAUDE_MEM_SETTINGS} not readable; nothing synced`] };
  }
  const settings = settingsOf(document);
  const updates = {};

  const gate = settings.CLAUDE_MEM_FILE_READ_GATE_ENABLED ?? "true";
  if (disableReadCache) {
    if (String(gate) !== "false") updates.CLAUDE_MEM_FILE_READ_GATE_ENABLED = "false";
    messages.push(`file read gate: ${String(gate) === "false" ? "already off" : "turning off"} (disableReadCache)`);
  } else {
    messages.push(`file read gate: left as "${gate}" (disableReadCache is off)`);
  }

  if (excludedProjects === null || excludedProjects.length === 0) {
    const current = String(settings.CLAUDE_MEM_EXCLUDED_PROJECTS ?? "").split(",").filter(Boolean);
    messages.push(`excluded projects: not managed by config.json (claude-mem keeps its ${current.length} pattern(s))`);
  } else {
    const normalized = normalizeExcludedProjects(excludedProjects);
    const currentValue = String(settings.CLAUDE_MEM_EXCLUDED_PROJECTS ?? "");
    const nextValue = normalized.join(",");
    if (currentValue !== nextValue) {
      updates.CLAUDE_MEM_EXCLUDED_PROJECTS = nextValue;
      const before = currentValue.split(",").filter(Boolean).length;
      messages.push(`excluded projects: ${before} -> ${normalized.length} pattern(s) from ${excludedProjects.length} config entries`);
    } else {
      messages.push(`excluded projects: already synced (${normalized.length} pattern(s))`);
    }
  }

  // The data dir itself is reported so a misconfigured CLAUDE_MEM_DATA_DIR is visible.
  {
    messages.push(`data dir: ${claudeMemDataDir()}`);
  }

  if (Object.keys(updates).length === 0) return { changed: false, messages };
  const ok = writeClaudeMemSettings(withUpdates(document, updates));
  if (!ok) messages.push("write failed; claude-mem settings unchanged");
  return { changed: ok, messages };
}
