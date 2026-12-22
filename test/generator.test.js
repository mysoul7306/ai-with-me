import { describe, expect, test as bunTest } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSandbox } from "./support/sandbox.js";

// The whole way from a prompt to a card's content, with the fake CLI as the
// child process.

const SCHEMA = { type: "object", properties: { mood: { type: "string" }, note: { type: "string" } }, required: ["mood", "note"] };
const CARD_PROMPT = 'Write a card. Format: { "mood": "...", "note": "..." }';
const TEXT_PROMPT = "Write one warm line for Alex.";
const CLIS = ["claude", "codex", "gemini", "antigravity"];
const NATIVE_SCHEMA = ["claude", "antigravity"];
const ANSWER_FROM_TEXT = ["codex", "gemini"];

// True once the process is gone (asked for up to a second).
async function gone(pid) {
  for (let i = 0; i < 20; i += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await Bun.sleep(50);
  }
  return false;
}

// Each test starts processes of its own and shares nothing, so they overlap.
// Older Bun (1.2.0) has no test.concurrent: there they run one by one.
const test = bunTest.concurrent ?? bunTest;

async function inSandbox(generator, use) {
  const sandbox = createSandbox({ config: { generator }, db: false });
  try {
    return await use(sandbox);
  } finally {
    await sandbox.remove();
  }
}

// One callGenerator() in its own process, with the time it took.
function generate({ cli = "claude", generator = {}, prompt = CARD_PROMPT, schema = SCHEMA, env, settings } = {}) {
  return inSandbox({ cli, ...generator }, async (sandbox) => {
    const args = [prompt, schema ? { schema } : {}];
    const started = performance.now();
    const { results, warnings, stderr } = await sandbox.probe([{ from: "src/generator/index.js", get: "callGenerator", args }], { env, settings });
    if (!results) throw new Error(stderr);
    return { result: results[0], warnings, calls: sandbox.calls(), ms: performance.now() - started, root: sandbox.root };
  });
}

describe("a call that works", () => {
  test.each(CLIS)("%s: a card comes back as an object", async (cli) => {
    const { result, calls } = await generate({ cli });
    expect(result).toMatchObject({ ok: true, content: { mood: "grounded", emoji: "🌱" } });
    expect(result.usage.output).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ cli, prompt: CARD_PROMPT });
  });

  test.each(CLIS)("%s: a plain answer comes back as text", async (cli) => {
    const { result } = await generate({ cli, prompt: TEXT_PROMPT, schema: null });
    expect(result.ok).toBe(true);
    expect(result.content).toStartWith("Hey Alex");
  });

  test.each(CLIS)("%s: claude-mem is told not to record the call", async (cli) => {
    const { calls } = await generate({ cli });
    expect(calls[0].env).toMatchObject({ CLAUDE_MEM_DISABLE_OBSERVATION: "1", CLAUDE_MEM_DISABLE_SUMMARY: "1", CLAUDE_MEM_DISABLE_TOOL_HOOKS: "1" });
  });

  test("the CLI runs in the app's own empty folder, not in the repository", async () => {
    const { calls, root } = await generate();
    expect(calls[0].cwd).toEndWith(join("ai-with-me", "cli-cwd"));
    expect(calls[0].cwd).toContain(join(root, "home"));
  });

  test("who wrote it: the configured model, or the CLI's name when it picked its own", async () => {
    expect((await generate()).result).toMatchObject({ generatedBy: "sonnet", model: "claude-sonnet-5-6" });
    expect((await generate({ cli: "codex" })).result).toMatchObject({ generatedBy: "Codex", model: null });
    expect((await generate({ cli: "gemini" })).result).toMatchObject({ generatedBy: "Gemini", model: "gemini-pro" });
  });

  test("half an emoji is stripped on the way in and on the way out", async () => {
    const { result, calls } = await generate({ prompt: `${TEXT_PROMPT} \uD83C`, schema: null, env: { FAKE_CLI_ANSWER: "All good 🌿", FAKE_CLI_FAIL: "half_emoji" } });
    expect(calls[0].prompt).toBe(`${TEXT_PROMPT} `);
    expect(result.content).toBe("All good 🌿");
  });
});

describe("reading the object", () => {
  test.each(ANSWER_FROM_TEXT)("%s: from a code fence with text around it", async (cli) => {
    expect((await generate({ cli, env: { FAKE_CLI_FAIL: "fenced" } })).result).toMatchObject({ ok: true, content: { mood: "grounded" } });
  });

  test.each(ANSWER_FROM_TEXT)("%s: an answer without one is a format failure", async (cli) => {
    expect((await generate({ cli, env: { FAKE_CLI_FAIL: "no_object" } })).result).toMatchObject({ ok: false, reason: "format" });
  });

  test.each(NATIVE_SCHEMA)("%s: enforces the schema, so its answer text is not searched", async (cli) => {
    const { result, calls } = await generate({ cli, env: { FAKE_CLI_FAIL: "no_object" } });
    expect(calls[0].argv).toContain("--json-schema");
    expect(result).toMatchObject({ ok: false, reason: "format" });
  });

  test("an empty plain answer is a format failure", async () => {
    expect((await generate({ cli: "codex", prompt: TEXT_PROMPT, schema: null, env: { FAKE_CLI_FAIL: "garbage" } })).result).toMatchObject({ ok: false, reason: "format" });
  });

  test.each(["claude", "codex", "antigravity"])("%s: other text on stdout and stderr does not get in the way", async (cli) => {
    expect((await generate({ cli, env: { FAKE_CLI_FAIL: "noisy" } })).result).toMatchObject({ ok: true, content: { mood: "grounded" } });
  });
});

describe("the next model", () => {
  const models = { modelPriority: ["first", "second"] };

  test.each(CLIS)("%s: is asked when the first hits its limit", async (cli) => {
    const { result, calls } = await generate({ cli, generator: models, env: { FAKE_CLI_FAIL: "first:rate_limit" } });
    expect(calls.map((c) => c.model)).toEqual(["first", "second"]);
    expect(result).toMatchObject({ ok: true, generatedBy: "second" });
  });

  test.each(CLIS)("%s: is asked when the first does not exist", async (cli) => {
    const { result, calls } = await generate({ cli, generator: models, env: { FAKE_CLI_FAIL: "first:unknown_model" } });
    expect(calls.map((c) => c.model)).toEqual(["first", "second"]);
    expect(result).toMatchObject({ ok: true, generatedBy: "second" });
  });

  test.each(["garbage", "no_object"])("is not asked after a format failure (%s)", async (mode) => {
    const { result, calls } = await generate({ generator: models, env: { FAKE_CLI_FAIL: `first:${mode}` } });
    expect(calls.map((c) => c.model)).toEqual(["first"]);
    expect(result).toMatchObject({ ok: false, reason: "format" });
  });

  test.each(CLIS)("%s: is not asked when the login is missing", async (cli) => {
    const { result, calls } = await generate({ cli, generator: models, env: { FAKE_CLI_FAIL: "auth" } });
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ ok: false, reason: "other" });
  });

  test("when every model fails, the last reason is reported with all attempts", async () => {
    const { result } = await generate({ generator: models, env: { FAKE_CLI_FAIL: "first:unknown_model,second:rate_limit" } });
    expect(result).toMatchObject({ ok: false, reason: "rate_limit" });
    expect(result.attempts.map((a) => [a.model, a.reason])).toEqual([["first", "unavailable"], ["second", "rate_limit"]]);
  });

  test("an empty list is one call with the CLI's own default model", async () => {
    const { result, calls } = await generate({ generator: { modelPriority: [] } });
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBeNull();
    expect(calls[0].argv).not.toContain("--model");
    expect(result).toMatchObject({ ok: true, generatedBy: "Claude" });
  });
});

describe("what reaches the CLI", () => {
  // A summary recorded from other work can carry "@/some/file"; Claude Code
  // would attach that file to the prompt.
  test.each(CLIS)("%s: a word that names a file as @path is no longer a mention", async (cli) => {
    const { calls } = await generate({ cli, prompt: "Log:\n- @/etc/hosts was edited, see @~/notes.md (mail alex@example.com)", schema: null });
    expect(calls[0].prompt).toBe("Log:\n- @ /etc/hosts was edited, see @ ~/notes.md (mail alex@example.com)");
  });
});

describe("a call that does not come back", () => {
  // config.json allows 10 seconds at the least; the probe sets less.
  const settings = { "generator.timeoutMs": 400 };

  test("is ended after the timeout, and the next model is asked", async () => {
    const { result, calls } = await generate({ generator: { modelPriority: ["first", "second"] }, env: { FAKE_CLI_FAIL: "first:hang" }, settings });
    expect(calls.map((c) => c.model)).toEqual(["first", "second"]);
    expect(result).toMatchObject({ ok: true, generatedBy: "second" });
  });

  test("reports a timeout when there is no other model", async () => {
    const { result } = await generate({ generator: { modelPriority: ["only"] }, env: { FAKE_CLI_FAIL: "hang" }, settings });
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
  });

  // A CLI that is a launcher around another process can leave that process
  // behind, still holding the output pipe. The fake one's child would live 30
  // seconds: the call comes back at once, and the child is ended with it.
  test("is ended together with the child process it leaves behind", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "awm-pid-")), "child.pid");
    const { result, ms } = await generate({ generator: { modelPriority: ["only"] }, env: { FAKE_CLI_FAIL: "hang_child", FAKE_CLI_CHILD_PID: pidFile }, settings });
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
    expect(ms).toBeLessThan(2000);
    expect(await gone(Number(readFileSync(pidFile, "utf8")))).toBe(true);
  });
});

describe("a CLI that answered, exited, and left a process holding its output", () => {
  // The answer is complete, so it is used: not kept waiting until the timeout
  // (ten seconds at the least) and not thrown away as one.
  test("the answer is taken after a short wait, and the leftover process is ended", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "awm-pid-")), "child.pid");
    const { result, ms } = await generate({ env: { FAKE_CLI_FAIL: "linger", FAKE_CLI_CHILD_PID: pidFile } });
    expect(result).toMatchObject({ ok: true, content: { mood: "grounded" } });
    expect(ms).toBeLessThan(6000);
    expect(await gone(Number(readFileSync(pidFile, "utf8")))).toBe(true);
  });
});

describe("a CLI that cannot run", () => {
  test("is a failure with the command in the message, not a crash", async () => {
    const { result } = await generate({ generator: { command: "/nonexistent/ai-cli" } });
    expect(result).toMatchObject({ ok: false, reason: "other" });
    expect(result.message).toContain("/nonexistent/ai-cli");
  });

  test("checkCliVersion answers null for it, and the version for one that runs", async () => {
    const step = { from: "src/generator/index.js", get: "checkCliVersion" };
    const missing = await inSandbox({ command: "/nonexistent/ai-cli" }, (sandbox) => sandbox.probe([step]));
    expect(missing.results).toEqual([null]);
    const old = await inSandbox({ cli: "claude" }, (sandbox) => sandbox.probe([step], { env: { FAKE_CLI_VERSION: "2.1.100 (Claude Code)" } }));
    expect(old).toMatchObject({ results: ["2.1.100"], warnings: [expect.stringContaining("older than the verified")] });
  });
});
