import { describe, expect, test } from "bun:test";
import { adapters, DEFAULT_GENERATOR } from "../src/generator/adapters/index.js";

const PROMPT = "Write a card for Alex.\nOutput JSON only. PROMPT-MARK";
const SCHEMA = { type: "object", properties: { mood: { type: "string" } }, required: ["mood"] };
const invoke = (id, extra = {}) => adapters[id].invocation({ prompt: PROMPT, model: null, schema: null, includeUserContext: true, cwd: "/", ...extra });
const parse = (id, proc, request = {}) => adapters[id].parse({ stdout: "", stderr: "", exitCode: 0, ...proc }, { model: null, schema: null, ...request });
const jsonl = (...events) => events.map((e) => JSON.stringify(e)).join("\n") + "\n";
const valueAfter = (args, flag) => args[args.indexOf(flag) + 1];

describe("every adapter", () => {
  const ids = Object.keys(adapters);

  test("the registry key is the id, and the default is one of them", () => {
    for (const id of ids) expect(adapters[id].id).toBe(id);
    expect(ids).toContain(DEFAULT_GENERATOR);
    expect(ids.toSorted()).toEqual(["antigravity", "claude", "codex", "gemini"]);
  });

  test.each(ids)("%s: carries what the app reads from it", (id) => {
    const { agentId, name, cliName, command, defaultModels, nativeSchema, verification } = adapters[id];
    for (const text of [agentId, name, cliName, command, verification]) expect(text).toBeString();
    expect(command).not.toMatch(/\s/);
    expect(defaultModels).toBeArray();
    expect(nativeSchema).toBeBoolean();
    for (const names of [adapters[id].configDirEnv, adapters[id].apiKeyEnv]) {
      expect(names).toBeArray();
      for (const name of names) expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  test.each(ids)("%s: the prompt goes in on stdin and never as an argument", (id) => {
    for (const extra of [{}, { model: "some-model" }, { schema: SCHEMA }]) {
      const { args, stdin, env } = invoke(id, extra);
      expect(stdin).toContain("PROMPT-MARK");
      expect(args.join(" ")).not.toContain("PROMPT-MARK");
      expect(args.every((a) => typeof a === "string")).toBe(true);
      expect(env).toBeObject();
    }
  });

  test.each(ids)("%s: names a model only when one is asked for", (id) => {
    expect(invoke(id, { model: "some-model" }).args).toContain("some-model");
    expect(invoke(id).args).not.toContain("--model");
    expect(invoke(id).args).not.toContain("-m");
  });

  // Codex is the exception: see its "no answer event" test.
  test.each(ids.filter((id) => id !== "codex"))("%s: output that is not in its format is a failure", (id) => {
    expect(parse(id, { stdout: "Welcome!\n" }).ok).toBe(false);
  });

  test.each(ids)("%s: a non-zero exit with nothing on stdout reports stderr", (id) => {
    expect(parse(id, { exitCode: 1, stderr: "something broke\nstack" })).toMatchObject({ ok: false, message: "something broke" });
    expect(parse(id, { exitCode: 7 })).toMatchObject({ ok: false, message: "exit 7" });
  });
});

describe("claude", () => {
  const answer = (extra = {}) => JSON.stringify({ type: "result", is_error: false, result: " hello ", ...extra });

  // Measured with 2.1.355: the CLI attaches a file written as @path in the
  // prompt even with no tools, and does not with this variable set.
  test("environment: the CLI is told not to attach files named in the prompt", () => {
    expect(invoke("claude").env).toEqual({ CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" });
  });

  test("arguments: no tools, no session file, no hooks, no MCP servers", () => {
    const { args, stdin } = invoke("claude", { model: "sonnet" });
    expect(stdin).toBe(PROMPT);
    expect(valueAfter(args, "--model")).toBe("sonnet");
    expect(valueAfter(args, "--output-format")).toBe("json");
    expect(valueAfter(args, "--tools")).toBe("");
    for (const flag of ["--print", "--no-session-persistence", "--strict-mcp-config"]) expect(args).toContain(flag);
    expect(JSON.parse(valueAfter(args, "--settings"))).toEqual({ disableAllHooks: true, enabledPlugins: { "claude-mem@thedotmack": false } });
    expect(args).not.toContain("--setting-sources");
    expect(args).not.toContain("--json-schema");
  });

  test("arguments: the schema as JSON, and no user context when it is turned off", () => {
    const { args } = invoke("claude", { schema: SCHEMA, includeUserContext: false });
    expect(JSON.parse(valueAfter(args, "--json-schema"))).toEqual(SCHEMA);
    expect(valueAfter(args, "--setting-sources")).toBe("project");
  });

  test("answer text, the answering model and its usage", () => {
    const stdout = answer({
      usage: { input_tokens: 2, cache_creation_input_tokens: 3000, cache_read_input_tokens: 500, output_tokens: 300 },
      // More input tokens on the helper model; the one with the output answered.
      modelUsage: { "claude-haiku-5": { inputTokens: 9000, outputTokens: 12 }, "claude-sonnet-5-6": { inputTokens: 2, outputTokens: 300 } },
    });
    expect(parse("claude", { stdout }, { model: "sonnet" })).toEqual({ ok: true, text: "hello", structured: null, model: "claude-sonnet-5-6", usage: { input: 3502, output: 300 } });
  });

  test("without modelUsage the asked-for model is reported", () => {
    expect(parse("claude", { stdout: answer() }, { model: "opus" })).toMatchObject({ ok: true, model: "opus", usage: null });
  });

  test("structured output is handed over as an object", () => {
    expect(parse("claude", { stdout: answer({ structured_output: { mood: "calm" } }) }, { schema: SCHEMA }).structured).toEqual({ mood: "calm" });
  });

  test("a limit carries its HTTP status, with exit 0 as well", () => {
    const stdout = JSON.stringify({ is_error: true, api_error_status: 429, result: "You've hit your limit\nmore" });
    for (const exitCode of [0, 1]) expect(parse("claude", { stdout, exitCode })).toEqual({ ok: false, status: 429, message: "You've hit your limit" });
  });
});

describe("codex", () => {
  const message = (text) => ({ type: "item.completed", item: { id: "item_1", type: "agent_message", text } });
  const done = { type: "turn.completed", usage: { input_tokens: 3000, cached_input_tokens: 500, output_tokens: 300 } };

  test("arguments: exec, read-only, no session file, no user config, prompt from stdin", () => {
    const { args, stdin } = invoke("codex", { model: "some-model" });
    expect(args[0]).toBe("exec");
    expect(args.at(-1)).toBe("-");
    expect(stdin).toBe(PROMPT);
    expect(valueAfter(args, "--sandbox")).toBe("read-only");
    expect(valueAfter(args, "-m")).toBe("some-model");
    for (const flag of ["--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"]) expect(args).toContain(flag);
  });

  // What the call is given was recorded from other work, so it must not be able
  // to act on it. Each of these took a tool away from the model when measured
  // with 0.179.0 (the agent tools only go with --no-subagents).
  test("arguments: text only - hooks, the shell, agent, image and web tools are switched off", () => {
    const { args } = invoke("codex");
    const disabled = args.flatMap((arg, i) => (arg === "--disable" ? [args[i + 1]] : []));
    for (const feature of ["hooks", "plugins", "apps", "shell_tool", "unified_exec", "view_image", "browser_use", "sleep_tool", "goals"]) expect(disabled).toContain(feature);
    expect(args).toContain("--no-subagents");
    const overrides = args.flatMap((arg, i) => (arg === "-c" ? [args[i + 1]] : []));
    expect(overrides).toContain('web_search="disabled"');
    expect(overrides).toContain("project_doc_max_bytes=0");
  });

  test("the last agent message is the answer", () => {
    const stdout = jsonl({ type: "thread.started", thread_id: "t" }, message("first"), { type: "item.completed", item: { type: "reasoning", text: "thinking" } }, message(" last "), done);
    expect(parse("codex", { stdout })).toEqual({ ok: true, text: "last", structured: null, model: null, usage: { input: 3000, output: 300 } });
  });

  test("an answer that is JSON stays text: the caller reads the object out", () => {
    expect(parse("codex", { stdout: jsonl(message('{"mood":"calm"}'), done) }, { schema: SCHEMA })).toMatchObject({ ok: true, text: '{"mood":"calm"}', structured: null });
  });

  test("a failed turn is a failure with the CLI's message", () => {
    const stdout = jsonl({ type: "turn.started" }, { type: "turn.failed", error: { message: "You've hit your usage limit." } });
    expect(parse("codex", { stdout, exitCode: 1 })).toEqual({ ok: false, status: null, message: "You've hit your usage limit." });
    expect(parse("codex", { stdout: jsonl({ type: "error", message: "stream closed" }), exitCode: 1 })).toMatchObject({ ok: false, message: "stream closed" });
  });

  // An API error can arrive as the whole JSON body, printed over several
  // lines: its first line alone would be "{".
  test("an error that is a JSON body over several lines keeps its message", () => {
    const body = JSON.stringify({ error: { message: "The model sonnet does not exist", type: "invalid_request_error" } }, null, 2);
    const failed = jsonl({ type: "turn.started" }, { type: "turn.failed", error: { message: body } });
    expect(parse("codex", { stdout: failed, exitCode: 1 })).toEqual({ ok: false, status: null, message: "The model sonnet does not exist" });
    const prefixed = jsonl({ type: "error", message: `unexpected status 400 Bad Request: ${body}` });
    expect(parse("codex", { stdout: prefixed, exitCode: 1 }).message).toBe("The model sonnet does not exist");
    const plain = jsonl({ type: "error", message: "stream closed\nbefore the turn ended" });
    expect(parse("codex", { stdout: plain, exitCode: 1 }).message).toBe("stream closed before the turn ended");
  });

  // `codex exec --json` writes an "error" event for a connection error it is
  // about to retry, too (codex-rs/exec: ServerNotification::Error is written
  // whatever its will_retry says, and only the others make the exit code 1).
  test("a connection error the CLI recovered from is not a failure", () => {
    const stdout = jsonl({ type: "turn.started" }, { type: "error", message: "Reconnecting... 1/5" }, message("hello"), done);
    expect(parse("codex", { stdout, exitCode: 0 })).toMatchObject({ ok: true, text: "hello" });
  });

  test("no answer event gives an empty text for the caller to refuse", () => {
    expect(parse("codex", { stdout: "Welcome!\n" })).toMatchObject({ ok: true, text: "", usage: null });
  });
});

describe("gemini", () => {
  const document = (extra) => JSON.stringify({ session_id: "s", ...extra }, null, 2);

  // "plan" would send every call to the Pro model (measured with 0.74.1).
  test("arguments: JSON output, the approval mode stated and not inherited", () => {
    const { args, stdin } = invoke("gemini", { model: "flash" });
    expect(stdin).toBe(PROMPT);
    expect(valueAfter(args, "--output-format")).toBe("json");
    expect(valueAfter(args, "--approval-mode")).toBe("default");
    expect(valueAfter(args, "-m")).toBe("flash");
  });

  // Without --skip-trust the CLI refuses the empty working directory (exit 55,
  // measured with 0.74.1), so every call would fail.
  test("arguments: the app's own directory is trusted, no extensions, no MCP servers", () => {
    const { args } = invoke("gemini");
    expect(args).toContain("--skip-trust");
    expect(valueAfter(args, "-e")).toBe("none");
    expect(valueAfter(args, "--allowed-mcp-server-names")).toBe("none");
  });

  // Measured with 0.74.1: with this file the CLI offers the model no tool.
  test("arguments: a policy file that denies every tool, written next to the working directory", () => {
    const { args, files } = adapters.gemini.invocation({ prompt: PROMPT, model: null, schema: null, includeUserContext: true, cwd: "/data/app/cli-cwd" });
    expect(valueAfter(args, "--policy")).toBe("/data/app/gemini-no-tools.toml");
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe("/data/app/gemini-no-tools.toml");
    expect(files[0].content).toContain('toolName = "*"');
    expect(files[0].content).toContain('decision = "deny"');
  });

  test("answer text, the answering model and the usage of all models", () => {
    const stats = { models: { "gemini-flash-lite": { tokens: { prompt: 900, candidates: 12 } }, "gemini-pro": { tokens: { prompt: 3000, candidates: 300 } } } };
    expect(parse("gemini", { stdout: document({ response: " hello\n", stats }) })).toEqual({ ok: true, text: "hello", structured: null, model: "gemini-pro", usage: { input: 3900, output: 312 } });
  });

  test("no stats: model and usage are unknown", () => {
    expect(parse("gemini", { stdout: document({ response: "hello" }) })).toMatchObject({ ok: true, model: null, usage: null });
  });

  test("an error document on stdout is a failure with its code", () => {
    expect(parse("gemini", { stdout: document({ error: { type: "ApiError", message: "quota exceeded", code: 429 } }), exitCode: 1 })).toEqual({ ok: false, status: 429, message: "quota exceeded" });
  });

  // With --output-format json the CLI prints its error document to stderr, as
  // `[ERROR] ` and pretty-printed JSON (packages/cli: errors.ts hands it to
  // emitFeedback, nonInteractiveCli.ts writes that to stderr).
  test("an error document on stderr is read as well", () => {
    const stderr = `[ERROR] ${document({ error: { type: "ApiError", message: "quota exceeded", code: 429 } })}\n`;
    expect(parse("gemini", { stderr, exitCode: 1 })).toMatchObject({ ok: false, status: 429, message: "quota exceeded" });
  });

  test("a known exit code is explained when nothing was printed", () => {
    expect(parse("gemini", { exitCode: 41 })).toMatchObject({ ok: false, message: "authentication failed" });
  });
});

describe("antigravity", () => {
  // The events of 1.6.1, with a real account.
  const init = { event: "init", conversation_id: "c", init: { cwd: "/", tools: ["ask_custom_permission"], permission_mode: "auto" } };
  const step = { event: "step_update", step_update: { step_index: 0 } };
  const result = (extra) => ({ event: "result", result: { conversation_id: "c", status: "SUCCESS", response: "hello", num_turns: 1, usage: { input_tokens: 3000, output_tokens: 300, thinking_tokens: 40, cache_read_tokens: 500, total_tokens: 3840 }, ...extra } });

  test("arguments: one user message as NDJSON, sandboxed, no shared server", () => {
    const { args, stdin } = invoke("antigravity", { model: "some-model", schema: SCHEMA });
    expect(valueAfter(args, "--input-format")).toBe("stream-json");
    expect(valueAfter(args, "--output-format")).toBe("stream-json");
    expect(valueAfter(args, "--model")).toBe("some-model");
    expect(JSON.parse(valueAfter(args, "--json-schema"))).toEqual(SCHEMA);
    for (const flag of ["--sandbox", "--no-server", "--disable-slash-commands"]) expect(args).toContain(flag);
    // Measured with 1.6.1: without these rules the model read a file outside
    // the working directory; with them reading, writing and commands are refused.
    expect(JSON.parse(valueAfter(args, "--settings")).permissions.deny).toEqual(["read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "command(*)", "mcp(*)"]);
    // One line, although the prompt has several.
    expect(stdin.endsWith("\n")).toBe(true);
    expect(stdin.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(stdin)).toEqual({ event: "user", message: { content: PROMPT } });
  });

  test("answer text and usage; the events name no model", () => {
    expect(parse("antigravity", { stdout: jsonl(init, step, result()) })).toEqual({ ok: true, text: "hello", structured: null, model: null, usage: { input: 3000, output: 300 } });
  });

  test("structured output is handed over as an object", () => {
    expect(parse("antigravity", { stdout: jsonl(init, result({ structured_output: { mood: "calm" } })) }, { schema: SCHEMA }).structured).toEqual({ mood: "calm" });
  });

  test("the result's status decides, not the exit code alone", () => {
    const stdout = jsonl(init, result({ status: "ERROR", response: "", error: { message: "quota exceeded" } }));
    expect(parse("antigravity", { stdout, exitCode: 0 })).toEqual({ ok: false, status: null, message: "quota exceeded" });
    expect(parse("antigravity", { stdout: jsonl(init, result()), exitCode: 3 }).ok).toBe(false);
  });

  test("a stream that ended without a result reports the AGY_ERROR line", () => {
    const stderr = 'loading\nAGY_ERROR: {"message":"authentication required"}\n';
    const { ok, message } = parse("antigravity", { stdout: jsonl(init, step), stderr, exitCode: 3 });
    expect(ok).toBe(false);
    expect(message).toContain("authentication required");
  });
});
