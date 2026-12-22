import { execFile } from "node:child_process";
import { mkdirSync, lstatSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { config } from "../config.js";
import { neutralizeMentions, sanitizeSurrogates, sanitizeDeep } from "../text.js";
import { adapters } from "./adapters/index.js";
import { writeAdapterFiles } from "./files.js";
import { runCommand, stopRunningCalls } from "./process.js";
import { compareVersions, jsonFromAnswer, versionOf } from "./parse.js";

// The AI that writes the cards: one CLI, chosen by config.generator.cli.
export const generator = adapters[config.generator.cli];

// The CLI runs from an empty, app-owned directory outside any git repo so it
// never discovers a project instruction file or project settings by accident,
// and so a memory tool that files sessions by directory does not put these
// calls under one of the user's projects. It lives in the user's cache dir,
// not the shared /tmp: /tmp is writable by other local users and gets pruned.
function cacheRoot() {
  if (platform() === "darwin") return join(homedir(), "Library", "Caches");
  const xdg = process.env.XDG_CACHE_HOME;
  return xdg && xdg.trim() ? xdg.trim() : join(homedir(), ".cache");
}
export const CLI_CWD = join(cacheRoot(), "ai-with-me", "cli-cwd");

// Ensured before every spawn (tmp cleaners and reinstalls may remove it).
function ensureCliCwd() {
  mkdirSync(CLI_CWD, { recursive: true, mode: 0o700 });
  const st = lstatSync(CLI_CWD);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${CLI_CWD} is not a plain directory`);
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) throw new Error(`${CLI_CWD} is owned by another user`);
}
try { ensureCliCwd(); } catch (err) { console.warn(`[generator] ${err.message}`); }

// Logs the CLI version once at startup and warns when it predates the one the
// adapter's flags were verified against.
export function checkCliVersion() {
  return new Promise((resolve) => {
    const cannotRun = (err) => { console.warn(`[generator] cannot run ${config.generator.command} --version: ${err.message}`); resolve(null); };
    // Older Bun (1.2.0) throws for a command that does not exist; newer ones
    // hand the error to the callback.
    try {
      execFile(config.generator.command, ["--version"], { timeout: 15000 }, (err, stdout) => {
        if (err) { cannotRun(err); return; }
        const version = versionOf(stdout);
        if (!version) console.warn(`[generator] unrecognized --version output: ${String(stdout).trim().slice(0, 80)}`);
        else if (generator.minVersion && compareVersions(version, generator.minVersion) < 0) console.warn(`[generator] ${generator.cliName} ${version} is older than the verified ${generator.minVersion}; generation flags may be rejected`);
        else console.log(`  ${generator.cliName} version ${version}`);
        resolve(version);
      });
    } catch (err) {
      cannotRun(err);
    }
  });
}

// claude-mem's own switches. Its hooks run inside whichever CLI is spawned and
// inherit this environment, where they turn into no-ops: a generation call
// leaves no observation and no summary behind, so it never becomes a session
// of the journey it describes. Each adapter adds what its own CLI offers on
// top (no hooks, no session file), and src/self-ref.js is the last net.
const MEMORY_OFF = {
  CLAUDE_MEM_DISABLE_TOOL_HOOKS: "1",
  CLAUDE_MEM_DISABLE_OBSERVATION: "1",
  CLAUDE_MEM_DISABLE_FILE_CONTEXT: "1",
  CLAUDE_MEM_DISABLE_SUMMARY: "1",
};

// Errors that legitimately warrant fallback to the next model in priority.
// Quality heuristics (short response, malformed JSON) do NOT trigger fallback.
export const FALLBACK_TRIGGERS = new Set(["rate_limit", "timeout", "unavailable"]);

const RATE_LIMIT_RE = /rate.?limit|limit reached|limit exceeded|weekly limit|session limit|usage limit|quota|too many requests|resource.?exhausted/i;
const UNAVAILABLE_RE = /overloaded|unavailable|unrecognized_model|not have access|does not exist|not found|unsupported model|model.{0,20}not supported/i;

function classifyFailure({ killed, spawnError, exitCode, status, text }) {
  if (killed) return "timeout";
  if (spawnError) return "other";
  if (status === 429 || RATE_LIMIT_RE.test(text)) return "rate_limit";
  if (status === 404 || status === 529 || (status >= 500 && status < 600) || UNAVAILABLE_RE.test(text)) return "unavailable";
  if (/timed? ?out|ETIMEDOUT/i.test(text)) return "timeout";
  return exitCode === 0 ? "format" : "other";
}

// Small semaphore: the first page load after a cache boundary can ask for up
// to 8 generations at once; each is a full CLI process.
let running = 0;
const waiters = [];
function acquire() {
  if (running < config.generator.maxConcurrent) { running += 1; return Promise.resolve(); }
  return new Promise((resolve) => waiters.push(resolve));
}
function release() {
  const next = waiters.shift();
  if (next) next(); else running -= 1;
}

async function runProcess({ args, stdin, env, files }) {
  try {
    ensureCliCwd();
    writeAdapterFiles(files);
  } catch (err) {
    const spawnError = Object.assign(new Error(`CLI working directory unavailable: ${err.message}`), { code: "CWD" });
    return { stdout: "", stderr: "", killed: false, spawnError, exitCode: null, signal: null };
  }
  return runCommand(config.generator.command, args, {
    cwd: CLI_CWD,
    env: { ...process.env, ...MEMORY_OFF, ...env },
    stdin,
    timeoutMs: config.generator.timeoutMs,
  });
}

function processFailure(proc) {
  if (proc.spawnError) {
    const message = proc.spawnError.code === "CWD" ? proc.spawnError.message : `cannot start ${config.generator.command}: ${proc.spawnError.message}`;
    return { ok: false, reason: "other", message };
  }
  return { ok: false, reason: "timeout", message: `killed after ${config.generator.timeoutMs}ms` };
}

// Runs one CLI call with one model (null = the CLI's own default model).
// Resolves to { ok: true, text, structured, model, usage }
//          or { ok: false, reason, message }, reason in
//          rate_limit | timeout | unavailable | format | other.
export async function runGenerator(prompt, { model = null, schema = null } = {}) {
  await acquire();
  try {
    const invocation = generator.invocation({
      prompt: neutralizeMentions(sanitizeSurrogates(prompt)),
      model,
      schema,
      includeUserContext: config.generator.includeUserContext,
      cwd: CLI_CWD,
    });
    const proc = await runProcess(invocation);
    if (proc.spawnError || proc.killed) return processFailure(proc);

    const parsed = generator.parse(proc, { model, schema });
    if (!parsed.ok) {
      // Classified by the adapter's message. stderr carries logs and warnings
      // too ("request timed out" while refreshing a model list), so it is read
      // only when the adapter found no message.
      const text = parsed.message || proc.stderr;
      return { ok: false, reason: classifyFailure({ ...proc, status: parsed.status ?? null, text }), message: parsed.message || `exit ${proc.exitCode}` };
    }

    const text = sanitizeSurrogates(parsed.text ?? "");
    if (!schema) {
      if (text.length === 0) return { ok: false, reason: "format", message: "empty result" };
      return { ok: true, text, structured: null, model: parsed.model ?? model, usage: parsed.usage ?? null };
    }
    // A CLI that enforces the schema must hand back the object; for the others
    // the object is read out of the answer text (the prompts ask for JSON only).
    const object = parsed.structured ?? (generator.nativeSchema ? null : jsonFromAnswer(text));
    if (!object || typeof object !== "object") {
      return { ok: false, reason: "format", message: generator.nativeSchema ? "no structured output in CLI result" : "the answer is not a JSON object" };
    }
    return { ok: true, text, structured: sanitizeDeep(object), model: parsed.model ?? model, usage: parsed.usage ?? null };
  } finally {
    release();
  }
}

// Tries models in order; falls back only on FALLBACK_TRIGGERS.
// Resolves to { ok: true, content, generatedBy, model, usage } or { ok: false, reason, message, attempts }.
// generatedBy is the configured model name, or the generator's name when the CLI picked its own default.
export async function callGenerator(prompt, { schema = null, models = config.generator.modelPriority } = {}) {
  const attempts = [];
  for (const alias of models.length > 0 ? models : [null]) {
    const res = await runGenerator(prompt, { model: alias, schema });
    const generatedBy = alias ?? generator.name;
    if (res.ok) {
      return { ok: true, content: schema ? res.structured : res.text, generatedBy, model: res.model ?? null, usage: res.usage };
    }
    attempts.push({ model: generatedBy, reason: res.reason, message: res.message });
    console.warn(`[generator] ${generatedBy} failed (${res.reason}): ${res.message}`);
    if (!FALLBACK_TRIGGERS.has(res.reason)) break;
  }
  const last = attempts[attempts.length - 1] ?? { reason: "other", message: "no model configured" };
  return { ok: false, reason: last.reason, message: last.message, attempts };
}

export { stopRunningCalls };
