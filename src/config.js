import { readFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { adapters, DEFAULT_GENERATOR } from "./generator/adapters/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Where config.json and cache/ live: the app folder, or AI_WITH_ME_DATA_DIR
// (the tests and the demo server use it to stay away from the real ones).
const dataDirOverride = process.env.AI_WITH_ME_DATA_DIR?.trim();
export const DATA_DIR = dataDirOverride ? resolve(dataDirOverride) : join(__dirname, "..");
const CONFIG_PATH = join(DATA_DIR, "config.json");

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const I18N_DIR = join(__dirname, "..", "i18n");

function availableLanguages() {
  try {
    return readdirSync(I18N_DIR).filter((f) => /^[a-z]{2}(-[A-Za-z]{2,4})?\.json$/.test(f)).map((f) => f.replace(/\.json$/, ""));
  } catch {
    return ["en"];
  }
}

// "~" and "~/..." are expanded; anything else is passed to spawn() as-is
// (no shell), so it must be a single executable path or a command on PATH.
function expandHome(p) {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

// claude-mem exclusion list: fail-closed. Only a non-empty array of path
// strings is managed; anything else (absent, null, [], wrong type) leaves
// claude-mem's own setting untouched, because a mistake here would silently
// re-enable recording of private directories.
function excludedProjectsSetting(raw, warnings) {
  if (!raw || !("excludedProjects" in raw)) return null;
  const value = raw.excludedProjects;
  if (!Array.isArray(value)) {
    warnings.push("claudeMem.excludedProjects must be an array of paths; claude-mem's exclusion list is left untouched");
    return null;
  }
  const entries = value.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim());
  if (entries.length !== value.length) {
    warnings.push(`claudeMem.excludedProjects: ${value.length - entries.length} empty or non-string entr${value.length - entries.length === 1 ? "y" : "ies"} ignored`);
  }
  if (entries.length === 0) {
    warnings.push("claudeMem.excludedProjects is empty; claude-mem's exclusion list is left untouched (remove the key to silence this)");
    return null;
  }
  return entries;
}

const DEFAULTS = {
  port: 3000,
  // Loopback only, so the journey API (session summaries) is not reachable from
  // the LAN. Set "host": "0.0.0.0" to expose it (no auth exists).
  host: "127.0.0.1",
  // Extra Host header names the server answers to: a DNS name given to this
  // machine, or the name a reverse proxy on this machine forwards. IP addresses
  // and the machine's own names need no entry when host is not loopback.
  allowedHosts: [],
  accentColor: null,
  language: "en",
  journey: {
    historyLimit: 20,
    // Project names filtered out of every aggregate. "observer-sessions" is a
    // claude-mem internal project. The app's own generation calls are kept out
    // of claude-mem (see src/generator), and past ones are recognized by prompt
    // template (src/self-ref.js), so no user project needs to be listed here.
    excludedProjectNames: ["observer-sessions"],
    weekStartDay: 1, // 0=Sun, 1=Mon, ..., 6=Sat
    // Which tools' sessions are shown, by the name claude-mem records them
    // under ("claude", "codex", "gemini", "antigravity", "cursor", ...).
    // Empty = every tool claude-mem recorded.
    agents: [],
    // Display names for tools this app has no name for: { "my-tool": "My Tool" }.
    agentLabels: {},
  },
  generator: {
    // The CLI that writes the cards: one of src/generator/adapters.
    cli: DEFAULT_GENERATOR,
    // Executable to run. null = the adapter's own default (claude, codex, gemini, agy).
    command: null,
    // Models tried in order. First success wins. Fallback only on explicit
    // operational failures (rate_limit / timeout / unavailable), never on
    // quality heuristics. Each generated section reports which model produced
    // it. null = the adapter's default; [] = the CLI's own default model.
    modelPriority: null,
    // Wall-clock limit per CLI call (ms). The child process is killed on expiry.
    timeoutMs: 120000,
    // How many CLI processes may run at once (first page load after cache
    // expiry can request up to 8 generations).
    maxConcurrent: 2,
    // Load the user's own instruction files into generation calls where the
    // CLI lets us choose (Claude Code: ~/.claude/CLAUDE.md and rules). This is
    // what gives the mirror cards the user's persona, but it is also the bulk
    // of the per-call input tokens. Set false for a cheaper, generic voice.
    includeUserContext: true,
  },
  claudeMem: {
    // Where claude-mem keeps claude-mem.db. null = ask claude-mem's own rules
    // (CLAUDE_MEM_DATA_DIR, then ~/.claude-mem/settings.json, then ~/.claude-mem).
    dataDir: null,
    disableReadCache: false,
    // null = not managed (key absent, empty or invalid) = never touch
    // claude-mem's own setting. Only a non-empty array is synced.
    excludedProjects: null,
    logPruner: {
      enabled: false,
      retentionDays: 7,
    },
  },
  logs: {
    // Once a month, after 5am on the 1st (checked hourly, caught up after
    // downtime), logs/*.log are truncated in place.
    // Safe with LaunchAgent — its open fd survives ftruncate, unlike rename.
    monthlyTruncate: false,
  },
};

// Keys the loader understands. Anything else in config.json is reported at
// startup so a typo or a key from another version does not sit there silently.
// `claude` is the generator section's name in claude-with-me; it is still read
// (with a notice) so a config carried over keeps its models.
const GENERATOR_KEYS = { cli: true, command: true, modelPriority: true, timeoutMs: true, maxConcurrent: true, includeUserContext: true };
const KNOWN_KEYS = {
  userName: true, role: true, avatar: true, port: true, host: true, allowedHosts: true,
  accentColor: true, language: true,
  journey: { historyLimit: true, excludedProjectNames: true, weekStartDay: true, agents: true, agentLabels: true },
  generator: GENERATOR_KEYS,
  claude: { model: true, modelPriority: true, cliPath: true, timeoutMs: true, maxConcurrent: true, includeUserContext: true },
  claudeMem: { dataDir: true, disableReadCache: true, excludedProjects: true, logPruner: { enabled: true, retentionDays: true } },
  logs: { monthlyTruncate: true },
};

function unknownKeys(obj, known, prefix = "") {
  if (!obj || typeof obj !== "object") return [];
  return Object.keys(obj).flatMap((key) => {
    const spec = known[key];
    if (spec === undefined) return [`${prefix}${key}`];
    if (typeof spec === "object") return unknownKeys(obj[key], spec, `${prefix}${key}.`);
    return [];
  });
}

function intInRange(value, { min, max, fallback, name, warnings }) {
  if (value === undefined || value === null) return fallback;
  // Number("") / Number(false) / Number([]) are all 0, which is a valid weekStartDay.
  const numeric = typeof value === "number" || (typeof value === "string" && value.trim() !== "");
  const n = numeric ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    warnings.push(`${name}=${JSON.stringify(value)} is not an integer in [${min}, ${max}]; using ${fallback}`);
    return fallback;
  }
  return n;
}

function stringArray(value, { fallback, name, warnings }) {
  if (value === undefined || value === null) return fallback;
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string" && v.trim())) {
    warnings.push(`${name} must be an array of non-empty strings; using ${JSON.stringify(fallback)}`);
    return fallback;
  }
  return value.map((v) => v.trim());
}

// "Example.local.:3000" -> "example.local", "[::1]:3000" -> "[::1]"
export function hostNameOf(value) {
  return (value ?? "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

// A configured name in the form a browser sends it: no port, no trailing dot,
// an international name as punycode. Null for what can never match a Host
// header (a URL, a path, a wildcard, an IPv6 address without brackets).
function configuredHostName(entry) {
  if (/[\/\s*@]/.test(entry)) return null;
  try {
    return hostNameOf(new URL(`http://${entry}`).hostname) || null;
  } catch {
    return null;
  }
}

function hostNameList(value, { name, warnings }) {
  const entries = nameList(value, { fallback: [], name, warnings });
  const names = entries.map(configuredHostName).filter(Boolean);
  const dropped = entries.length - names.length;
  if (dropped > 0) warnings.push(`${name}: ${dropped} entr${dropped === 1 ? "y" : "ies"} ignored (write the host name only, like "nas.example": no scheme, no path, no wildcard)`);
  return names;
}

// A list where one bad entry must not discard the good ones: for a hide list,
// falling back to the default would show the very projects the user listed.
function nameList(value, { fallback, name, warnings }) {
  if (value === undefined || value === null) return fallback;
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) {
    warnings.push(`${name} must be an array of strings; using ${JSON.stringify(fallback)}`);
    return fallback;
  }
  const entries = list.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim());
  const ignored = list.length - entries.length;
  if (ignored > 0) warnings.push(`${name}: ${ignored} empty or non-string entr${ignored === 1 ? "y" : "ies"} ignored`);
  return entries.length > 0 || list.length === 0 ? entries : fallback;
}

// { "tool name": "Display Name" }; entries that are not a pair of non-empty
// strings are dropped one by one.
function labelMap(value, { name, warnings }) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    warnings.push(`${name} must be an object like { "my-tool": "My Tool" }; ignored`);
    return {};
  }
  const pairs = Object.entries(value).filter(([key, label]) => key.trim() && typeof label === "string" && label.trim());
  const ignored = Object.keys(value).length - pairs.length;
  if (ignored > 0) warnings.push(`${name}: ${ignored} entr${ignored === 1 ? "y" : "ies"} without a name ignored`);
  return Object.fromEntries(pairs.map(([key, label]) => [key.trim().toLowerCase(), label.trim()]));
}

function booleanSetting(value, { fallback, name, warnings }) {
  if (value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  warnings.push(`${name}=${JSON.stringify(value)} is not a boolean; using ${fallback}`);
  return fallback;
}

function pathSetting(value, { name, warnings }) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !value.trim()) {
    warnings.push(`${name} must be a path; ignored`);
    return null;
  }
  return expandHome(value.trim());
}

function readRawConfig() {
  let text;
  try {
    text = readFileSync(CONFIG_PATH, "utf-8");
  } catch (err) {
    if (err?.code === "ENOENT") {
      console.error(`[config] ${CONFIG_PATH} not found. Copy config.json.example to config.json and edit it.`);
    } else {
      console.error(`[config] config.json could not be read: ${err.message}`);
    }
    process.exit(1);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    console.error(`[config] config.json is not valid JSON: ${err.message}`);
    process.exit(1);
  }
}

// A model name that is another CLI's default (an example file copied with only
// "cli" changed) would be refused by this CLI on every call.
function foreignModels(models, adapter) {
  const foreign = Object.values(adapters).filter((other) => other !== adapter).flatMap((other) => other.defaultModels.map((model) => ({ model, owner: other.cliName })));
  return models.flatMap((model) => {
    if (adapter.defaultModels.includes(model)) return [];
    const hit = foreign.find((entry) => entry.model === model);
    return hit ? [{ model, owner: hit.owner }] : [];
  });
}

// claude-with-me read "claude.model" as the first model when there was no list.
function legacySection(claude) {
  const single = typeof claude.model === "string" && claude.model.trim() ? claude.model.trim() : null;
  const modelPriority = claude.modelPriority ?? (single ? [...new Set([single, ...adapters.claude.defaultModels])] : undefined);
  return { ...claude, command: claude.cliPath, modelPriority };
}

// The generator section. A config carried over from claude-with-me has it
// under "claude" (with cliPath for the executable); that one is read when
// there is no "generator" section.
function generatorSettings(raw, warnings) {
  const named = typeof raw.generator === "string";
  if (named) warnings.push(`"generator" is a section, not a name; ${JSON.stringify(raw.generator)} is read as { "cli": ${JSON.stringify(raw.generator)} }`);
  const given = named ? { cli: raw.generator } : raw.generator;
  const legacy = !given && raw.claude && typeof raw.claude === "object";
  if (legacy) warnings.push('"claude" is now "generator" (with "cli": "claude", and "command" in place of "cliPath"); the old section is still read');
  else if (raw.claude) warnings.push('"claude" is ignored because "generator" is set');
  const section = (legacy ? legacySection(raw.claude) : given) ?? {};
  const prefix = legacy ? "claude" : "generator";

  let cli = typeof section.cli === "string" ? section.cli.trim().toLowerCase() : DEFAULTS.generator.cli;
  if (!Object.hasOwn(adapters, cli) || (section.cli != null && typeof section.cli !== "string")) {
    warnings.push(`generator.cli=${JSON.stringify(section.cli)} is not one of ${Object.keys(adapters).join(", ")}; using ${DEFAULTS.generator.cli}`);
    cli = DEFAULTS.generator.cli;
  }
  const adapter = adapters[cli];

  if (section.command != null && (typeof section.command !== "string" || !section.command.trim())) {
    warnings.push(`${prefix}.${legacy ? "cliPath" : "command"}=${JSON.stringify(section.command)} is not a path or a command name; using ${adapter.command}`);
  }
  const command = typeof section.command === "string" && section.command.trim() ? expandHome(section.command.trim()) : adapter.command;
  if (/\s|\$/.test(command)) {
    warnings.push(`${prefix}.${legacy ? "cliPath" : "command"}=${JSON.stringify(command)} is run without a shell; it must be one executable (no arguments, no $VARS)`);
  }

  if (section.modelPriority != null && !Array.isArray(section.modelPriority)) {
    warnings.push(`${prefix}.modelPriority=${JSON.stringify(section.modelPriority)} is not an array (e.g. ${JSON.stringify(adapter.defaultModels.length > 0 ? adapter.defaultModels : ["model-name"])}) and is ignored`);
  }
  const listed = Array.isArray(section.modelPriority)
    ? stringArray(section.modelPriority, { fallback: adapter.defaultModels, name: `${prefix}.modelPriority`, warnings })
    : adapter.defaultModels;
  const foreign = foreignModels(listed, adapter);
  for (const { model, owner } of foreign) {
    warnings.push(`${prefix}.modelPriority: ${JSON.stringify(model)} is a ${owner} model name and is left out for ${adapter.cliName}`);
  }
  const kept = listed.filter((model) => !foreign.some((entry) => entry.model === model));
  const modelPriority = foreign.length > 0 && kept.length === 0 ? adapter.defaultModels : kept;

  return {
    cli,
    command,
    modelPriority,
    timeoutMs: intInRange(section.timeoutMs, { min: 10000, max: 600000, fallback: DEFAULTS.generator.timeoutMs, name: `${prefix}.timeoutMs`, warnings }),
    maxConcurrent: intInRange(section.maxConcurrent, { min: 1, max: 8, fallback: DEFAULTS.generator.maxConcurrent, name: `${prefix}.maxConcurrent`, warnings }),
    includeUserContext: booleanSetting(section.includeUserContext, { fallback: DEFAULTS.generator.includeUserContext, name: `${prefix}.includeUserContext`, warnings }),
  };
}

function loadConfig() {
  const raw = readRawConfig();
  const warnings = [];

  if (!raw.userName || !raw.role || !raw.avatar) {
    console.error("[config] userName, role, avatar are required in config.json");
    process.exit(1);
  }

  for (const key of unknownKeys(raw, KNOWN_KEYS)) {
    warnings.push(`unknown key "${key}" is ignored`);
  }

  if (!("host" in raw)) {
    warnings.push(`host not set: accepting local connections only (set "host": "0.0.0.0" to expose on the LAN, no auth)`);
  } else if (typeof raw.host !== "string" || !raw.host.trim()) {
    warnings.push(`host=${JSON.stringify(raw.host)} is not an address or a name; using ${DEFAULTS.host}`);
  }
  const languages = availableLanguages();
  let language = typeof raw.language === "string" ? raw.language.trim() : DEFAULTS.language;
  if (!languages.includes(language)) {
    warnings.push(`language=${JSON.stringify(raw.language)} has no i18n file (available: ${languages.join(", ")}); using en`);
    language = "en";
  }

  const accentColor = raw.accentColor ?? DEFAULTS.accentColor;
  if (accentColor !== null && !HEX_COLOR.test(accentColor)) {
    warnings.push(`accentColor=${JSON.stringify(accentColor)} is not #RRGGBB; the generator will suggest one instead`);
  }

  const config = {
    userName: raw.userName,
    role: raw.role,
    avatar: raw.avatar,
    port: intInRange(raw.port, { min: 1, max: 65535, fallback: DEFAULTS.port, name: "port", warnings }),
    host: typeof raw.host === "string" && raw.host.trim() ? raw.host.trim().toLowerCase() : DEFAULTS.host,
    allowedHosts: hostNameList(raw.allowedHosts, { name: "allowedHosts", warnings }),
    accentColor: accentColor !== null && HEX_COLOR.test(accentColor) ? accentColor : null,
    language,
    journey: {
      historyLimit: intInRange(raw.journey?.historyLimit, { min: 1, max: 500, fallback: DEFAULTS.journey.historyLimit, name: "journey.historyLimit", warnings }),
      excludedProjectNames: nameList(raw.journey?.excludedProjectNames, { fallback: DEFAULTS.journey.excludedProjectNames, name: "journey.excludedProjectNames", warnings }),
      weekStartDay: intInRange(raw.journey?.weekStartDay, { min: 0, max: 6, fallback: DEFAULTS.journey.weekStartDay, name: "journey.weekStartDay", warnings }),
      agents: nameList(raw.journey?.agents, { fallback: DEFAULTS.journey.agents, name: "journey.agents", warnings }).map((name) => name.toLowerCase()),
      agentLabels: labelMap(raw.journey?.agentLabels, { name: "journey.agentLabels", warnings }),
    },
    generator: generatorSettings(raw, warnings),
    claudeMem: {
      dataDir: pathSetting(raw.claudeMem?.dataDir, { name: "claudeMem.dataDir", warnings }),
      disableReadCache: booleanSetting(raw.claudeMem?.disableReadCache, { fallback: DEFAULTS.claudeMem.disableReadCache, name: "claudeMem.disableReadCache", warnings }),
      excludedProjects: excludedProjectsSetting(raw.claudeMem, warnings),
      logPruner: {
        enabled: booleanSetting(raw.claudeMem?.logPruner?.enabled, { fallback: DEFAULTS.claudeMem.logPruner.enabled, name: "claudeMem.logPruner.enabled", warnings }),
        retentionDays: intInRange(raw.claudeMem?.logPruner?.retentionDays, { min: 1, max: 3650, fallback: DEFAULTS.claudeMem.logPruner.retentionDays, name: "claudeMem.logPruner.retentionDays", warnings }),
      },
    },
    logs: {
      monthlyTruncate: booleanSetting(raw.logs?.monthlyTruncate, { fallback: DEFAULTS.logs.monthlyTruncate, name: "logs.monthlyTruncate", warnings }),
    },
  };

  for (const w of warnings) console.warn(`[config] ${w}`);
  return config;
}

export const config = loadConfig();
