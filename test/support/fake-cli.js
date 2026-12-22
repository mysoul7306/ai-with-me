#!/usr/bin/env bun
// Stands in for the four CLIs that can write the cards. It looks at its
// arguments to tell which one it is, reads the prompt the way that CLI does,
// and prints an invented answer in that CLI's output format. No network, no
// account, no model.
//
//   FAKE_CLI_RECORD=<file>  append one JSON line per call: { cli, argv, stdin, prompt, model, env, cwd }
//   FAKE_CLI_FAIL=<rules>   "<mode>" for every call, or "<model>:<mode>,<model>:<mode>"
//                           ("default" = no model was asked for)
//   FAKE_CLI_ANSWER=<text>  the answer text, instead of the invented card
//
// Modes: rate_limit | unknown_model | auth   the CLI's own failure
//        garbage       exit 0, but the output is not in the CLI's format
//        no_object     a good envelope whose answer holds no JSON object
//        fenced        the object inside a code fence, with text around it
//        half_emoji    a good answer with a cut-off emoji at the end of its text
//        noisy         other text on stdout and stderr before a good answer
//        retried       Codex only: a connection error it recovered from
//        hang          never answers; ends on SIGTERM
//        hang_child    same, and leaves a child behind that holds stdout open
//        linger        a good answer, exit 0, and a child left holding stdout open
//
//   FAKE_CLI_CHILD_PID=<file>  where hang_child and linger write that child's pid
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const argv = process.argv.slice(2);
const option = (...names) => {
  const at = argv.findIndex((arg) => names.includes(arg));
  return at === -1 ? null : argv[at + 1] ?? null;
};

function cliOf() {
  if (argv[0] === "exec") return "codex";
  if (option("--input-format") === "stream-json") return "antigravity";
  if (argv.includes("--print")) return "claude";
  if (option("--output-format") === "json") return "gemini";
  return null;
}

// --- Invented answers --------------------------------------------------------

const EMOJIS = { "platform-core": "🔩", atlas: "🗺️", pulse: "💗", tower: "🗼", ledger: "📒", lantern: "🏮" };

const CARDS = {
  traits: {
    traits: [
      { icon: "🌐", title: "Platform Generalist", desc: "Comfortable across stacks, weak on none." },
      { icon: "🧭", title: "Decisions Over Code", desc: "Trade-off clarity before line count." },
      { icon: "🔭", title: "Curious Operator", desc: "Logs first, stack traces second." },
      { icon: "🤝", title: "AI as Teammate", desc: "A different tool for each kind of work, the same respect for all of them." },
      { icon: "🛠️", title: "Builder by Default", desc: "Small releases, short loops." },
    ],
  },
  userToAi: {
    userToAi: "honest historian · context keeper · debugging buddy",
    aiToUser: "teammate · thinking partner · sounding board",
    bond: "two minds debugging the same problem",
    keywords: [
      "trust built session by session", "honest about limits", "shipping over polishing", "questions before answers",
      "decisions on the same page", "small wins celebrated", "context kept across days", "second opinion on demand",
      "comfortable disagreeing", "quiet loops of progress",
    ],
  },
  quote: {
    quote: "We don't build alone.\n<span>The terminal stays open longer than any meeting.</span>\nThe best code of the week was a conversation.",
    explanation: "Tools become teammates when you let them ask back.\nThe loop matters more than any single prompt.",
  },
  mood: { mood: "grounded", emoji: "🌱", note: "Two changes landed yesterday and the next batch can wait until coffee.", adjustment: "One quiet hour before the next review would be enough." },
  decorEmojis: { decorEmojis: ["🌐", "⚙️", "🛠️", "🧩", "📐", "🧭", "🔧", "✨", "🔩", "📡", "🗺️", "📒"] },
  accentColor: { accentColor: "#10B981", reason: "calm and steady" },
};

const WEEKLY = `**platform-core**
Moved the auth gateway to a stricter token rotation policy and smoothed out the clock-skew edge cases. The staging deploy that had been wobbling for a week went through.

**atlas**
Shipped the geo-fence opt-out flow with the analytics team and ran two rounds of pairing on the propagation tests.

**pulse**
A quiet week. Two anomalies on the dashboards both turned out to be batch jobs, and the runbook got a little sharper.`;

const VOICE = `Hey Alex, the rhythm is showing. 🌿
A lot of small marks of us figuring things out together.
I like how you never shortcut around the why. Let's keep going.`;

// The last line of the emoji prompt lists the project names after a colon.
function emojiAnswer(prompt) {
  const names = (prompt.trim().split("\n").at(-1).split(/:\s*/)[1] ?? "").split(/,\s*/).filter(Boolean);
  return { emojis: names.map((project) => ({ project, emoji: EMOJIS[project] ?? "📦" })) };
}

// Every card prompt spells out the keys it wants, in each language.
function answerTo(prompt) {
  const key = Object.keys(CARDS).find((k) => prompt.includes(`"${k}"`));
  if (key) return { object: CARDS[key] };
  if (prompt.includes('"emojis"')) return { object: emojiAnswer(prompt) };
  return { text: /grouped by project|프로젝트별로/.test(prompt) ? WEEKLY : VOICE };
}

// --- Output in each CLI's format ------------------------------------------------

const lines = (...events) => events.map((e) => JSON.stringify(e)).join("\n");
const LIMIT = "You've hit your usage limit. Try again later.";

const CLIS = {
  claude: {
    version: "2.1.354 (Claude Code)",
    prompt: (stdin) => stdin,
    model: () => option("--model"),
    answer: ({ text, object, model }) => ({
      stdout: JSON.stringify({
        type: "result", subtype: "success", is_error: false, api_error_status: null, result: text,
        ...(object && option("--json-schema") ? { structured_output: object } : {}),
        usage: { input_tokens: 2, cache_creation_input_tokens: 3000, cache_read_input_tokens: 500, output_tokens: 300 },
        // The CLI also touches a small model of its own; the answer is the other one.
        modelUsage: { "claude-haiku-5": { inputTokens: 900, outputTokens: 12 }, [`claude-${model ?? "sonnet"}-5-6`]: { inputTokens: 2, outputTokens: 300 } },
      }),
    }),
    fail: {
      rate_limit: () => ({ code: 1, stdout: JSON.stringify({ type: "result", is_error: true, api_error_status: 429, result: "You've hit your session limit · resets 5pm" }) }),
      unknown_model: (model) => ({ code: 1, stdout: JSON.stringify({ type: "result", is_error: true, api_error_status: 404, result: `There's an issue with the selected model (${model}). It may not exist or you may not have access to it.` }) }),
      auth: () => ({ code: 1, stdout: JSON.stringify({ type: "result", is_error: true, api_error_status: 401, result: "Invalid API key · Please run /login" }) }),
    },
  },

  codex: {
    version: "codex-cli 0.179.0",
    prompt: (stdin) => stdin,
    model: () => option("-m"),
    answer: ({ text, retried }) => ({
      stdout: lines(
        { type: "thread.started", thread_id: "00000000-0000-0000-0000-000000000000" },
        { type: "turn.started" },
        ...(retried ? [{ type: "error", message: "Reconnecting... 1/5 (stream disconnected before completion)" }] : []),
        { type: "item.completed", item: { id: "item_0", type: "reasoning", text: "Reading the prompt." } },
        { type: "item.completed", item: { id: "item_1", type: "agent_message", text } },
        { type: "turn.completed", usage: { input_tokens: 3000, cached_input_tokens: 500, output_tokens: 300, reasoning_output_tokens: 40 } }
      ),
    }),
    fail: {
      rate_limit: () => ({ code: 1, stdout: lines({ type: "turn.started" }, { type: "error", message: LIMIT }, { type: "turn.failed", error: { message: LIMIT } }) }),
      unknown_model: (model) => {
        const message = `The '${model}' model is not supported when using Codex with a ChatGPT account.`;
        return { code: 1, stdout: lines({ type: "turn.started" }, { type: "error", message }, { type: "turn.failed", error: { message } }) };
      },
      auth: () => ({ code: 1, stderr: "Not logged in. Run codex login first." }),
    },
  },

  // Answers are one pretty-printed document on stdout. Errors go to stderr,
  // pretty-printed as well, behind an "[ERROR] " prefix.
  gemini: {
    version: "0.74.1",
    prompt: (stdin) => stdin,
    model: () => option("-m"),
    answer: ({ text, model }) => ({
      stdout: JSON.stringify({
        session_id: "00000000-0000-0000-0000-000000000000",
        response: text,
        stats: { models: {
          "gemini-flash-lite": { tokens: { prompt: 900, candidates: 12, total: 912 } },
          [model ?? "gemini-pro"]: { tokens: { prompt: 3000, candidates: 300, total: 3300 } },
        } },
      }, null, 2),
    }),
    fail: Object.fromEntries(Object.entries({
      rate_limit: { exit: 1, type: "TerminalQuotaError", message: "You have exhausted your capacity on this model. Your quota will reset after 5h.", code: 429 },
      unknown_model: { exit: 1, type: "ModelNotFoundError", message: "Requested entity was not found.", code: 404 },
      auth: { exit: 41, type: "FatalAuthenticationError", message: "Please set an Auth method before running.", code: 41 },
    }).map(([mode, { exit, ...error }]) => [mode, () => ({ code: exit, stderr: `[ERROR] ${JSON.stringify({ session_id: "0", error }, null, 2)}` })])),
  },

  antigravity: {
    version: "1.6.1",
    prompt: (stdin) => JSON.parse(stdin.trim().split("\n")[0]).message.content,
    model: () => option("--model"),
    answer: ({ text, object }) => ({
      stdout: lines(
        { event: "init", conversation_id: "00000000-0000-0000-0000-000000000000", init: { cwd: process.cwd(), tools: ["ask_custom_permission"], permission_mode: "auto" } },
        { event: "step_update", step_update: { step_index: 0, state: "DONE" } },
        { event: "result", result: {
          conversation_id: "00000000-0000-0000-0000-000000000000", status: "SUCCESS", response: text, num_turns: 1,
          ...(object && option("--json-schema") ? { structured_output: object } : {}),
          usage: { input_tokens: 3000, output_tokens: 300, thinking_tokens: 40, cache_read_tokens: 500, total_tokens: 3840 },
        } }
      ),
    }),
    fail: Object.fromEntries(Object.entries({
      rate_limit: "RESOURCE_EXHAUSTED: quota exceeded for this model",
      unknown_model: "model not found",
      auth: "authentication required",
    }).map(([mode, message]) => [mode, () => ({
      code: mode === "auth" ? 1 : 3,
      stdout: lines({ event: "result", result: { status: "ERROR", response: "", error: { message } } }),
      stderr: `AGY_ERROR: ${JSON.stringify({ message })}`,
    })])),
  },
};

// --- One call ---------------------------------------------------------------------

function failureMode(model) {
  const rules = (process.env.FAKE_CLI_FAIL ?? "").split(",").filter(Boolean).map((rule) => rule.split(":"));
  const hit = rules.find(([name, mode]) => !mode || name === (model ?? "default"));
  return hit ? hit[1] ?? hit[0] : null;
}

function record(entry) {
  const file = process.env.FAKE_CLI_RECORD;
  if (!file) return;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("CLAUDE_MEM_")));
  appendFileSync(file, `${JSON.stringify({ ...entry, argv, env, cwd: process.cwd() })}\n`);
}

function finish({ stdout = "", stderr = "", code = 0 }) {
  if (stderr) process.stderr.write(`${stderr}\n`);
  if (stdout) process.stdout.write(`${stdout}\n`);
  process.exitCode = code;
}

function respond(cli, mode, model, prompt) {
  if (cli.fail[mode]) return cli.fail[mode](model);
  if (mode === "garbage") return { stdout: "Welcome! Something else entirely." };
  const { object = null, text = JSON.stringify(object) } = mode === "no_object" ? { text: "I would rather talk about it." } : answerTo(prompt);
  const answer = process.env.FAKE_CLI_ANSWER ?? (mode === "fenced" ? `Here it is:\n\n\`\`\`json\n${text}\n\`\`\`\nAnything else?` : text);
  const output = cli.answer({ text: mode === "half_emoji" ? `${answer}\uD83C` : answer, object, model, retried: mode === "retried" });
  return mode === "noisy" ? { stdout: `Update available\n${output.stdout}`, stderr: "warning: a config file was not found" } : output;
}

function main() {
  if (argv.includes("--version")) {
    // Which CLI is asked for cannot be told from "--version" alone.
    console.log(process.env.FAKE_CLI_VERSION ?? CLIS.claude.version);
    return;
  }
  const name = cliOf();
  if (!name) return finish({ code: 2, stderr: `fake-cli: unknown command line: ${argv.join(" ")}` });

  const cli = CLIS[name];
  const stdin = readFileSync(0, "utf-8");
  const prompt = cli.prompt(stdin);
  const model = cli.model();
  record({ cli: name, stdin, prompt, model });

  const mode = failureMode(model);
  if (mode === "hang_child" || mode === "linger") {
    const left = spawn("/bin/sleep", ["30"], { stdio: ["ignore", "inherit", "inherit"] });
    if (process.env.FAKE_CLI_CHILD_PID) writeFileSync(process.env.FAKE_CLI_CHILD_PID, String(left.pid));
    // Not waited for: in "linger" this process ends while the child lives on.
    left.unref();
  }
  if (mode === "hang" || mode === "hang_child") {
    setInterval(() => {}, 1000);
    process.on("SIGTERM", () => process.exit(143));
    return;
  }
  finish(respond(cli, mode, model, prompt));
}

main();
