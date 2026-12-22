// An invented claude-mem database for the demo server and the README
// screenshot: several AI coding tools, six projects, six weeks. Every title and
// name is made up. Times are relative to the moment it runs, everything else is
// the same on every run.
//
//   bun test/support/demo-db.js <empty folder>
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createMemDb, DAY, HOUR, MINUTE } from "./mem-db.js";

const TOLD_SESSIONS = 247;
const OLDEST_DAY = 41;
const PROMPT_ONLY_SESSIONS = 6;

// platform_source as claude-mem writes it, with its share of the sessions.
// Gemini CLI has two spellings there: live hooks and the history import.
const AGENTS = [["claude", 62], ["codex", 20], ["gemini", 7], ["gemini-cli", 3], ["antigravity-cli", 8]];
const CLAUDE_MODELS = ["claude-fable-5-2", "claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5-6"];
const TYPES = ["feature", "bugfix", "refactor", "change", "discovery", "decision"];

// The first rows of History, newest first: all four tools, a row with more
// types than fit on one line, and rows told by their observations alone.
const RECENT = [
  { day: 1, hour: 16, agent: "claude", project: "platform-core", title: "Auth gateway hardening", done: "Token rotation policy tightened. Clock skew tolerance retuned for downstream services.",
    types: ["bugfix", "change", "decision", "discovery", "security_note", "refactor", "feature", "security_alert", "sensitive", "docs", "test", "perf"] },
  { day: 1, hour: 14, agent: "codex", project: "ledger", observed: ["Flaky reconciliation test pinned to a fixed clock", "Rounding rule moved into one helper", "Two dead fixtures dropped"], types: ["bugfix", "refactor", "change"] },
  { day: 1, hour: 11, agent: "gemini", project: "atlas", title: "Map tile licensing survey", done: "Four providers compared on price, attribution and offline use. Two are left on the list.", types: ["discovery", "decision"] },
  { day: 2, hour: 17, agent: "antigravity-cli", project: "lantern", title: "Onboarding screens, first pass", done: "Three screens clickable end to end, with placeholder copy.", types: ["feature", "change"] },
  { day: 2, hour: 10, agent: "claude", project: "atlas", title: "Geo-fence opt-out flow shipped", done: "Coordinated with the analytics team, ran two pairing rounds on propagation tests.", types: ["feature", "discovery", "change", "decision", "bugfix"] },
  { day: 3, hour: 15, agent: "claude", project: "pulse", title: "Anomaly triage runbook update", done: "Two false positives this week. The runbook now tells batch from live signals.", types: ["discovery", "change"] },
  { day: 3, hour: 9, agent: "codex", project: "tower", title: "Rollback script rehearsal", done: "Dry run on a copy finished in four minutes; the freeze window can stay short.", types: ["change", "decision"] },
  { day: 4, hour: 13, agent: "claude", project: "tower", title: "Migration freeze paperwork", done: "Rollback plan signed off with the platform team, freeze window booked.", types: ["decision"], model: null },
];

const WORK = {
  "platform-core": [["Session cache eviction", "Entries expire by last use now."], ["Retry budget for the token service", "Three attempts, then a clear error."], ["Config loader cleanup", "One place reads the environment."]],
  atlas: [["Layer switcher keyboard support", "Arrow keys and a visible focus ring."], ["Marker clustering threshold", "Clusters split one zoom level earlier."], ["Polygon import from CSV", "Bad rows are listed instead of skipped."]],
  pulse: [["Alert deduplication window", "The same alert stays quiet for ten minutes."], ["Dashboard load time", "First chart in under a second."], ["Metric naming pass", "Units are part of every name."]],
  tower: [["Deploy lock message", "It says who holds the lock and since when."], ["Canary split by region", "One region first, the rest an hour later."], ["Old release cleanup", "Only the last ten stay."]],
  ledger: [["Quarterly reconciliation", "Three pending entries reviewed and closed."], ["Currency rounding edge cases", "Half cents round the same way everywhere."], ["Export for the auditors", "One file per account, checksummed."]],
  lantern: [["Empty state illustrations", "Four of them, light and dark."], ["Form error wording", "Every message says what to do next."], ["Settings page layout", "Two columns on wide screens."]],
};
const PROJECTS = Object.keys(WORK);

// A fixed sequence, so two runs give the same sessions.
function randomFrom(seed) {
  let state = seed;
  const next = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  return { int: (min, max) => min + Math.floor(next() * (max - min + 1)), pick: (list) => list[Math.floor(next() * list.length)] };
}

function pickAgent(random) {
  let ticket = random.int(1, AGENTS.reduce((sum, [, share]) => sum + share, 0));
  return AGENTS.find(([, share]) => (ticket -= share) <= 0)[0];
}

// Work done with other tools often ends without a summary, as in a real database.
function olderSpec(random) {
  const agent = pickAgent(random);
  const project = random.pick(PROJECTS);
  const [title, done] = random.pick(WORK[project]);
  const unsummarized = agent !== "claude" && random.int(1, 3) === 1;
  return {
    day: random.int(5, OLDEST_DAY - 1), hour: random.int(8, 18), minute: random.int(0, 50), agent, project,
    ...(unsummarized ? { observed: [title, done.replace(/\.$/, "")] } : { title, done }),
    types: [...new Set([random.pick(TYPES), random.pick(TYPES)])], extra: random.int(10, 55),
  };
}

function sessionOf(spec, index, midnight) {
  const { day, hour, minute = 20, agent, project, title, done, observed = [], types, extra = 30 } = spec;
  const model = agent === "claude" ? CLAUDE_MODELS[index % CLAUDE_MODELS.length] : null;
  const titles = observed.length > 0 ? observed : [title];
  return {
    id: `demo-${index + 1}`, agent, project, prompt: "An invented prompt for the demo.",
    startedAt: midnight - day * DAY + hour * HOUR + minute * MINUTE,
    model: "model" in spec ? spec.model : model,
    summaries: title ? [{ request: title, investigated: "", completed: done }] : [],
    observations: [
      ...types.map((type, i) => ({ type, title: titles[i % titles.length] })),
      { type: types[0], title: titles[0], count: extra },
    ],
  };
}

export function createDemoDb(dir, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  if (existsSync(join(dir, "claude-mem.db"))) throw new Error(`${dir} already holds a claude-mem.db`);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const random = randomFrom(7);

  const first = { day: OLDEST_DAY, hour: 9, agent: "claude", project: "platform-core", title: "First session", done: "Said hello and read the README together.", types: ["discovery"] };
  const older = Array.from({ length: TOLD_SESSIONS - RECENT.length - 1 }, () => olderSpec(random));
  const told = [...RECENT, ...older, first].map((spec, i) => sessionOf(spec, i, midnight));
  // A prompt and nothing else: claude-mem has the row, the page must not show it.
  const promptOnly = Array.from({ length: PROMPT_ONLY_SESSIONS }, (_, i) => ({
    id: `demo-prompt-only-${i + 1}`, agent: AGENTS[i % AGENTS.length][0], project: PROJECTS[i % PROJECTS.length],
    startedAt: midnight - (i + 1) * DAY + 12 * HOUR, prompt: "A prompt that led nowhere.",
  }));

  const db = createMemDb(dir);
  db.add(...told, ...promptOnly);
  db.close();
  return { path: db.path, told: told.length, promptOnly: promptOnly.length };
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target) {
    console.error("usage: bun test/support/demo-db.js <empty folder>");
    process.exit(1);
  }
  const { path, told, promptOnly } = createDemoDb(resolve(target));
  console.log(`${path}: ${told} sessions to show, ${promptOnly} with a prompt only`);
}
