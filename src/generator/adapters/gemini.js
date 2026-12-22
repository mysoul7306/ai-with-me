import { dirname, join } from "node:path";
import { firstLine, jsonFromAnswer, lastJsonObject } from "../parse.js";

// Google Gemini CLI (headless mode: stdin is not a terminal). Written from the
// official documentation and measured with the real 0.74.1 binary in a
// container, against a stand-in for the API on loopback. Not yet run with a
// real account.
//
// Isolation of a generation call:
// - --policy with one rule that denies every tool. What the call is given
//   (session titles and summaries) is data recorded from other work, so it
//   must not be able to act on an instruction hidden in there. Measured: with
//   the file the CLI offers the model no tool (ten without it), and a tool
//   call in the answer comes back as "not found" with nothing changed on disk.
//   The file is added to the user's policies; an administrator's policy
//   still ranks above it. A file the CLI cannot read is reported and ignored,
//   so it is written whole and never truncated in place (../files.js).
// - --approval-mode default: stated, so a mode from the user's settings is not
//   inherited. A tool call that needs approval is denied in headless mode.
//   Not "plan": that mode sends every call to the Pro model (measured), and
//   offers file-writing tools the default headless mode does not.
// - -e none and --allowed-mcp-server-names none: no extensions, no MCP servers.
// - --skip-trust: the call runs from an empty app-owned directory, which the
//   CLI otherwise refuses as untrusted (exit 55). No project GEMINI.md there.
// What stays: the hooks in the user's ~/.gemini/settings.json run (measured;
// only a system settings file switches them off, and replacing that would drop
// an administrator's policy), and the CLI saves the conversation under
// ~/.gemini/tmp.
//
// The CLI has no schema flag, so the JSON object is read out of the answer.

// stats.models lists every model the CLI touched; the one that answered is
// the one that produced the candidate tokens.
function answeringModel(stats) {
  const entries = Object.entries(stats?.models ?? {});
  if (entries.length === 0) return null;
  const score = ([, m]) => m?.tokens?.candidates ?? 0;
  return [...entries].sort((a, b) => score(b) - score(a))[0][0];
}

function usageOf(stats) {
  const models = Object.values(stats?.models ?? {});
  if (models.length === 0) return null;
  const sum = (key) => models.reduce((total, m) => total + (m?.tokens?.[key] ?? 0), 0);
  return { input: sum("prompt"), output: sum("candidates") };
}

// In JSON mode an error is not printed to stdout: it goes to stderr as a
// multi-line JSON document, after warnings and sometimes a stack trace.
function errorOf(json, stderr) {
  if (json?.error) return json.error;
  const text = String(stderr ?? "");
  const at = text.lastIndexOf("\n{\n");
  return (jsonFromAnswer(at >= 0 ? text.slice(at + 1) : text) ?? {}).error ?? null;
}

// Written next to the working directory before each call (see `files`).
const POLICY_FILE = "gemini-no-tools.toml";
const POLICY = `# Written by ai-with-me for its own card generation calls: text only.
[[rule]]
toolName = "*"
decision = "deny"
priority = 999
denyMessage = "This call writes text only; no tool is available."
`;

// 41 = authentication, 42 = input, 44 = sandbox, 52 = configuration, 53 = turn limit, 55 = untrusted folder.
const EXIT_NOTES = { 41: "authentication failed", 42: "invalid input", 44: "sandbox error", 52: "invalid configuration", 53: "turn limit reached", 55: "the working directory is not trusted" };

export default {
  id: "gemini",
  agentId: "gemini",
  name: "Gemini",
  cliName: "Gemini CLI",
  command: "gemini",
  // Empty = the CLI's own default model.
  defaultModels: [],
  lightModel: null,
  minVersion: "0.74.1",
  verification: "measured with the real CLI (0.74.1) against a stand-in API, not yet run with a real account",
  nativeSchema: false,
  configDirEnv: [],
  apiKeyEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],

  invocation({ prompt, model, cwd }) {
    const policyPath = join(dirname(cwd), POLICY_FILE);
    const args = [
      "--output-format", "json",
      ...(model ? ["-m", model] : []),
      "--policy", policyPath,
      "--approval-mode", "default",
      "--skip-trust",
      "-e", "none",
      "--allowed-mcp-server-names", "none",
    ];
    return { args, stdin: prompt, env: {}, files: [{ path: policyPath, content: POLICY }] };
  },

  parse({ stdout, stderr, exitCode }) {
    const json = lastJsonObject(stdout);
    const error = errorOf(json, stderr);
    if (exitCode !== 0 || !json || error) {
      const message = error?.message || EXIT_NOTES[exitCode] || stderr || `exit ${exitCode}`;
      return { ok: false, status: typeof error?.code === "number" ? error.code : null, message: firstLine(message) };
    }
    return {
      ok: true,
      text: typeof json.response === "string" ? json.response.trim() : "",
      structured: null,
      model: answeringModel(json.stats),
      usage: usageOf(json.stats),
    };
  },
};
