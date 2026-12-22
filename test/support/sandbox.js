import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { createMemDb } from "./mem-db.js";

// A throwaway folder with its own home, config.json, cache/ and claude-mem
// database, and the environment that points the app at it. src/config.js reads
// config.json once per process, so every configuration under test runs in a
// process of its own (probe() or startServer()).

export const REPO = join(import.meta.dir, "..", "..");
export const FAKE_CLI = join(import.meta.dir, "fake-cli.js");
const PREFIX = "ai-with-me-test-";
const PROBE = join(import.meta.dir, "probe.js");
const SERVER_START_MS = 10000;

const BASE_CONFIG = { userName: "Alex", role: "Software Engineer", avatar: "🧑‍💻", host: "127.0.0.1", accentColor: "#10B981", language: "en" };

// Only system folders and this Bun on PATH, so no installed AI CLI can be
// reached by its name. HOME is replaced, so neither can ~/.claude-mem.
function isolatedEnv(root, extra) {
  const inherited = Object.entries(process.env).filter(([key]) => !/^(CLAUDE|AI_WITH_ME_|FAKE_CLI_|XDG_|CODEX_|GEMINI_)/.test(key));
  return {
    ...Object.fromEntries(inherited),
    HOME: join(root, "home"),
    PATH: [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter),
    AI_WITH_ME_DATA_DIR: join(root, "app"),
    // Bun's own cache would be written into this home, possibly by a CLI call
    // that outlives its server, after the folder was removed.
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
    ...extra,
  };
}

function mergeConfig(root, { generator, claudeMem, ...rest }) {
  return {
    ...BASE_CONFIG,
    // A config with only the old "claude" section must not get a "generator" one.
    ...("claude" in rest && !generator ? {} : { generator: { command: FAKE_CLI, ...generator } }),
    claudeMem: { dataDir: join(root, "mem"), ...claudeMem },
    ...rest,
  };
}

function freePort() {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);
  return port;
}

/**
 * config:  config.json on top of the base one; `undefined` values leave a key out
 * db:      false = no database file; else options for createMemDb()
 * Returns { root, memDir, db, configure, probe, startServer, calls, remove }.
 */
export function createSandbox({ config = {}, db = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), PREFIX));
  const memDir = join(root, "mem");
  const recordFile = join(root, "cli-calls.jsonl");
  for (const name of ["home", "app", "mem"]) mkdirSync(join(root, name));

  const configure = (next) => writeFileSync(join(root, "app", "config.json"), JSON.stringify(mergeConfig(root, next), null, 2));
  configure(config);
  const memDb = db === false ? null : createMemDb(memDir, db);
  const env = (extra = {}) => isolatedEnv(root, { FAKE_CLI_RECORD: recordFile, ...extra });
  const servers = [];

  return {
    root, memDir, db: memDb, configure,

    // Runs the steps in one fresh process (see probe.js).
    // -> { results, warnings, exitCode, stderr }
    async probe(steps, { env: extra, settings = {} } = {}) {
      const child = Bun.spawn([process.execPath, PROBE], { cwd: REPO, env: env(extra), stdin: new Blob([JSON.stringify({ steps, settings })]), stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      const line = stdout.trim().split("\n").at(-1);
      return { ...(exitCode === 0 ? JSON.parse(line) : { results: null, warnings: [] }), exitCode, stderr };
    },

    // server.js itself on a free port. -> { url, get, alive, stop }
    async startServer({ env: extra } = {}) {
      const port = freePort();
      configure({ ...config, port });
      const child = Bun.spawn([process.execPath, "server.js"], { cwd: REPO, env: env(extra), stdin: "ignore", stdout: "ignore", stderr: "pipe" });
      const stderr = new Response(child.stderr).text();
      const url = `http://127.0.0.1:${port}`;
      const server = {
        url,
        get: async (path, init) => (await fetch(`${url}${path}`, init)).json(),
        alive: () => child.exitCode === null,
        async stop() { child.kill(); await child.exited; return stderr; },
      };
      servers.push(server);
      await waitForServer(url, child, stderr);
      return server;
    },

    // What the fake CLI was called with, in order.
    calls() {
      try {
        return readFileSync(recordFile, "utf-8").trim().split("\n").map((line) => JSON.parse(line));
      } catch (err) {
        if (err.code === "ENOENT") return [];
        throw err;
      }
    },

    async remove() {
      await Promise.all(servers.filter((s) => s.alive()).map((s) => s.stop()));
      memDb?.close();
      if (dirname(root) === tmpdir().replace(/\/$/, "") && basename(root).startsWith(PREFIX)) rmSync(root, { recursive: true, force: true });
    },
  };
}

async function waitForServer(url, child, stderr) {
  const deadline = Date.now() + SERVER_START_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server.js exited with ${child.exitCode}: ${await stderr}`);
    try {
      await fetch(`${url}/api/config`);
      return;
    } catch {
      await Bun.sleep(20);
    }
  }
  throw new Error(`server.js did not answer on ${url}`);
}
