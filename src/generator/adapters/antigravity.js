import { firstLine, jsonLines } from "../parse.js";

// Google Antigravity CLI (`agy`), print mode over stream-json. Run with a real
// account against 1.6.1 (plain answer, --json-schema, and what the deny rules
// below refuse).
//
// The prompt goes in as one NDJSON message on stdin, not as an argument: an
// argument is visible to other processes and limited in length.
//
// Isolation of a generation call:
// - --settings with deny rules for every permission the CLI has a rule for:
//   files, commands, URLs, downloads, MCP tools. What the call is given
//   (session titles and summaries) is data recorded from other work, so it
//   must not be able to act on an instruction hidden in there. Measured with
//   1.6.1: without the rules the model read a file outside the working
//   directory when asked to; with them reading, writing and running a command
//   were each refused ("matches user-configured deny rule"). The settings apply
//   to this call only and are not saved.
// - --sandbox: terminal restrictions, should a command be allowed after all.
// - --no-server: an embedded server for this call, not the shared one.
// - --disable-slash-commands: the prompt is never expanded as a command or skill.
// What stays: web search (the CLI has no permission rule for it, and the
// strictest permission mode does not stop it either), the user's global rules
// and hooks, and the conversation in the CLI's own history (`agy conversations`
// lists and cleans them). The CLI has no switch for these.
const ISOLATION_SETTINGS = JSON.stringify({
  permissions: {
    deny: ["read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "command(*)", "mcp(*)"],
  },
});

function resultOf(events) {
  return events.findLast((e) => e.event === "result")?.result ?? null;
}

function usageOf(usage) {
  if (!usage) return null;
  return { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 };
}

// On failure the CLI writes `AGY_ERROR: {...}` to stderr.
function stderrMessage(stderr) {
  const line = String(stderr ?? "").split("\n").find((l) => l.includes("AGY_ERROR")) ?? stderr;
  return firstLine(String(line ?? "").replace(/^.*AGY_ERROR:\s*/, ""));
}

export default {
  id: "antigravity",
  agentId: "antigravity",
  name: "Antigravity",
  cliName: "Antigravity CLI",
  command: "agy",
  // Empty = the CLI's own default model (`agy models` lists the names).
  defaultModels: [],
  lightModel: null,
  minVersion: "1.6.1",
  verification: "verified with a real account",
  // The CLI enforces the JSON schema itself (--json-schema).
  nativeSchema: true,
  configDirEnv: [],
  apiKeyEnv: [],

  invocation({ prompt, model, schema }) {
    const args = [
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--sandbox",
      "--no-server",
      "--disable-slash-commands",
      "--settings", ISOLATION_SETTINGS,
      ...(model ? ["--model", model] : []),
      ...(schema ? ["--json-schema", JSON.stringify(schema)] : []),
    ];
    const message = JSON.stringify({ event: "user", message: { content: prompt } });
    return { args, stdin: `${message}\n`, env: {} };
  },

  // A stream can keep going after a failed turn, so the verdict is the result
  // event's status, not the exit code alone. The events of 1.6.1 do not name
  // the model (its init event carries cwd, tools and permission_mode); should
  // a later init name it, it is taken.
  parse({ stdout, stderr, exitCode }) {
    const events = jsonLines(stdout);
    const result = resultOf(events);
    if (!result || result.status !== "SUCCESS" || exitCode !== 0) {
      const message = result?.error?.message ?? (typeof result?.error === "string" ? result.error : null);
      return { ok: false, status: null, message: firstLine(message) || stderrMessage(stderr) || `exit ${exitCode}` };
    }
    const init = events.find((e) => e.event === "init")?.init;
    return {
      ok: true,
      text: typeof result.response === "string" ? result.response.trim() : "",
      structured: result.structured_output ?? null,
      model: typeof init?.model === "string" ? init.model : null,
      usage: usageOf(result.usage),
    };
  },
};
