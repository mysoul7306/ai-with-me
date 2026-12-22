// The app with invented data: a demo claude-mem database, a fake CLI and a demo
// config in a temporary folder. The real config.json, cache/ and claude-mem
// database are never read, and no AI CLI is called.
//
//   bun test/support/demo-server.js            http://127.0.0.1:3940
//   DEMO_PORT=3950 DEMO_GENERATOR=codex bun test/support/demo-server.js
//
// FAKE_CLI_* variables (see fake-cli.js) are passed on, for example
// FAKE_CLI_FAIL=rate_limit to look at the failure states.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createDemoDb } from "./demo-db.js";

const REPO = join(import.meta.dir, "..", "..");
const DEFAULT_PORT = 3940;
const HISTORY_ROWS = 8;

const root = mkdtempSync(join(tmpdir(), "ai-with-me-demo-"));
const memDir = join(root, "mem");
for (const name of ["home", "app"]) mkdirSync(join(root, name));
createDemoDb(memDir);

const config = {
  userName: "Alex",
  role: "Software Engineer",
  avatar: "🧑‍💻",
  port: Number(process.env.DEMO_PORT) || DEFAULT_PORT,
  host: "127.0.0.1",
  accentColor: "#10B981",
  language: "en",
  journey: { historyLimit: HISTORY_ROWS },
  generator: { cli: process.env.DEMO_GENERATOR || "claude", command: join(import.meta.dir, "fake-cli.js") },
  claudeMem: { dataDir: memDir },
};
writeFileSync(join(root, "app", "config.json"), JSON.stringify(config, null, 2));

const inherited = Object.entries(process.env).filter(([key]) => !/^(CLAUDE|AI_WITH_ME_|XDG_)/.test(key));
const server = Bun.spawn([process.execPath, "server.js"], {
  cwd: REPO,
  env: {
    ...Object.fromEntries(inherited),
    HOME: join(root, "home"),
    PATH: [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter),
    AI_WITH_ME_DATA_DIR: join(root, "app"),
    // Bun's own cache would be written into this home, possibly by a CLI call
    // that outlives its server, after the folder was removed.
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  },
  stdin: "ignore",
  stdout: "inherit",
  stderr: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => server.kill());

const exitCode = await server.exited;
rmSync(root, { recursive: true, force: true });
process.exit(server.signalCode ? 0 : exitCode);
