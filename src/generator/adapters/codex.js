import { firstLine, jsonFromAnswer, jsonLines, oneLine } from "../parse.js";

// OpenAI Codex CLI (`codex exec`). Written from the official documentation and
// measured with the real 0.179.0 binary in a container, against a stand-in for
// the API on loopback. Not yet run with a real account.
//
// Isolation of a generation call:
// - --ephemeral: no session file under ~/.codex/sessions.
// - --ignore-user-config: ~/.codex/config.toml is not loaded (no MCP servers).
//   The global ~/.codex/AGENTS.md still is, like a persona.
// - --ignore-rules and project_doc_max_bytes=0: no project instruction files.
// - --disable hooks: hooks.json is read even without the user config, so hooks
//   are switched off by feature.
// - --skip-git-repo-check: the call runs from an empty directory, not a repo.
// - Text only. What the call is given (session titles and summaries) is data
//   recorded from other work, so it must not be able to act on an instruction
//   hidden in there. Measured, by what the CLI sends to the model:
//   shell_tool, unified_exec, view_image and web_search="disabled" take away
//   the shell, the image reader and the web; --no-subagents takes away the
//   agent tools (--disable multi_agent alone does not); sleep_tool and goals
//   take away theirs. What the CLI still offers: tools to wait and to message
//   or ask the user, and its script tool, whose only members are the clock,
//   MCP resource listing (no server is configured) and apply_patch. With --sandbox read-only a patch needs an approval, which
//   `codex exec` refuses. Answering with those calls from the stand-in API
//   changed nothing on disk; the same calls without these flags wrote a file
//   and ran a command.
//
// The CLI can enforce a schema only from a file and under OpenAI's strict
// rules, so the JSON object is read out of the answer instead.
const DISABLED_FEATURES = ["hooks", "plugins", "apps", "memories", "multi_agent", "shell_tool", "unified_exec", "browser_use", "image_generation", "view_image", "sleep_tool", "goals"];

// A turn that completed is a success even when the stream reconnected on the
// way: the CLI reports an error it recovered from with the same `error` event.
function failureOf(events, stderr, exitCode) {
  const failedTurn = events.findLast((e) => e.type === "turn.failed");
  const completed = events.some((e) => e.type === "turn.completed");
  const failed = failedTurn ?? (completed ? null : events.findLast((e) => e.type === "error"));
  if (!failed && exitCode === 0) return null;
  const reported = failed?.error?.message ?? failed?.message ?? null;
  if (reported === null) return firstLine(stderr) || `exit ${exitCode}`;
  // An API error can arrive as the whole JSON body, over several lines.
  const inner = jsonFromAnswer(reported)?.error?.message;
  return oneLine(typeof inner === "string" && inner ? inner : reported) || `exit ${exitCode}`;
}

function usageOf(events) {
  const usage = events.findLast((e) => e.type === "turn.completed")?.usage;
  if (!usage) return null;
  return { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 };
}

export default {
  id: "codex",
  // The agent id claude-mem records this tool's own sessions under.
  agentId: "codex",
  name: "Codex",
  cliName: "Codex CLI",
  command: "codex",
  // Empty = the CLI's own default model; model names change too often to pin.
  defaultModels: [],
  lightModel: null,
  minVersion: "0.179.0",
  verification: "measured with the real CLI (0.179.0) against a stand-in API, not yet run with a real account",
  nativeSchema: false,
  configDirEnv: ["CODEX_HOME"],
  apiKeyEnv: ["CODEX_API_KEY", "OPENAI_API_KEY"],

  invocation({ prompt, model }) {
    const args = [
      "exec",
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--skip-git-repo-check",
      "--sandbox", "read-only",
      "--no-subagents",
      "--color", "never",
      "-c", "project_doc_max_bytes=0",
      "-c", 'web_search="disabled"',
      ...DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]),
      ...(model ? ["-m", model] : []),
      "-",
    ];
    return { args, stdin: prompt, env: {} };
  },

  // --json prints one event per line. The answer is the last agent_message
  // item; the events do not name the model that answered.
  parse({ stdout, stderr, exitCode }) {
    const events = jsonLines(stdout);
    const failure = failureOf(events, stderr, exitCode);
    if (failure) return { ok: false, status: null, message: failure };
    const answer = events.findLast((e) => e.type === "item.completed" && e.item?.type === "agent_message");
    return {
      ok: true,
      text: typeof answer?.item?.text === "string" ? answer.item.text.trim() : "",
      structured: null,
      model: null,
      usage: usageOf(events),
    };
  },
};
