// Runs exports of the app's modules in a process of its own and prints the
// results as one JSON line. Started by sandbox.js with, on stdin:
//
//   { settings: { "generator.timeoutMs": 300 },
//     steps: [{ from: "src/db.js", get: "getStats", args: [] },
//             { sql: "UPDATE ...", params: [] }] }
//
// A step reads an export (calling it when it is a function) or changes the
// sandbox's claude-mem database between two reads.
import { join } from "node:path";
import { Database } from "bun:sqlite";

const REPO = join(import.meta.dir, "..", "..");
const { settings, steps } = await Bun.stdin.json();

const warnings = [];
console.warn = (...args) => warnings.push(args.join(" "));
console.error = (...args) => warnings.push(args.join(" "));
console.log = () => {};

const { config } = await import(join(REPO, "src", "config.js"));
// For values config.json cannot carry, such as a timeout below its lower
// limit. This process ends right after, so nothing else sees the change.
for (const [path, value] of Object.entries(settings)) {
  const keys = path.split(".");
  const parent = keys.slice(0, -1).reduce((node, key) => node[key], config);
  parent[keys.at(-1)] = value;
}

function changeDb({ sql, params = [] }) {
  const db = new Database(join(config.claudeMem.dataDir, "claude-mem.db"));
  db.prepare(sql).run(...params);
  db.close();
  return null;
}

async function read({ from, get, args = [] }) {
  const value = (await import(join(REPO, from)))[get];
  return typeof value === "function" ? value(...args) : value;
}

const results = [];
for (const step of steps) results.push((await (step.sql ? changeDb(step) : read(step))) ?? null);

process.stdout.write(`${JSON.stringify({ results, warnings })}\n`);
// A CLI call that is still open must not keep a finished probe waiting.
process.exit(0);
