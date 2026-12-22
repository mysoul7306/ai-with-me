import { firstLine, lastJsonObject } from "../parse.js";

// Claude Code CLI. Verified with a real account against 2.1.302 and 2.1.354.
//
// Isolation of a generation call:
// - disableAllHooks: no user or plugin hooks run, so claude-mem does not record
//   the dashboard's own calls as sessions and the user's Stop hooks cannot
//   rewrite the output. ~/.claude/CLAUDE.md (persona) is still loaded.
// - enabledPlugins claude-mem=false: belt and braces for the same reason.
// - --no-session-persistence: no transcript .jsonl under ~/.claude/projects.
// - --tools "": pure text generation, no tool use on the user's machine.
// - --strict-mcp-config: no MCP servers are started.
// - CLAUDE_CODE_DISABLE_ATTACHMENTS: the CLI attaches a file named as @path in
//   the prompt by itself, tools or no tools (measured: four ways of writing it
//   were attached, none with this set). The prompt boundary breaks such words
//   as well (src/text.js); this is the second lock.
const ISOLATION_SETTINGS = JSON.stringify({
  disableAllHooks: true,
  enabledPlugins: { "claude-mem@thedotmack": false },
});

// modelUsage lists every model the CLI touched; the one that answered is the
// one that produced the output tokens.
function answeringModel(modelUsage, requested) {
  const entries = Object.entries(modelUsage ?? {});
  if (entries.length === 0) return requested;
  const score = ([, u]) => (u?.outputTokens ?? 0) * 1e6 + (u?.inputTokens ?? 0) + (u?.cacheCreationInputTokens ?? 0) + (u?.cacheReadInputTokens ?? 0);
  return [...entries].sort((a, b) => score(b) - score(a))[0][0];
}

function usageOf(usage) {
  if (!usage) return null;
  return {
    input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    output: usage.output_tokens ?? 0,
  };
}

export default {
  id: "claude",
  // The agent id claude-mem records this tool's own sessions under.
  agentId: "claude",
  // What the narrator is called in the prompts and on the page.
  name: "Claude",
  cliName: "Claude Code CLI",
  command: "claude",
  // sonnet first keeps usage inside Claude Pro session and weekly budgets out
  // of the box; Max users can switch to ["opus", "sonnet"].
  defaultModels: ["sonnet", "opus"],
  // Tried first for trivial classification, when the user listed it.
  lightModel: "sonnet",
  // Oldest CLI the flags below were verified against.
  minVersion: "2.1.302",
  verification: "verified with a real account",
  // The CLI enforces the JSON schema itself (--json-schema).
  nativeSchema: true,
  // Environment the CLI reads that a login service does not inherit: where its
  // own settings live, and the names (never the values) of its API keys.
  configDirEnv: ["CLAUDE_CONFIG_DIR"],
  apiKeyEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"],

  invocation({ prompt, model, schema, includeUserContext }) {
    const args = [
      "--print",
      ...(model ? ["--model", model] : []),
      "--output-format", "json",
      "--tools", "",
      "--no-session-persistence",
      "--strict-mcp-config",
      "--settings", ISOLATION_SETTINGS,
    ];
    if (!includeUserContext) args.push("--setting-sources", "project");
    if (schema) args.push("--json-schema", JSON.stringify(schema));
    return { args, stdin: prompt, env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" } };
  },

  parse({ stdout, stderr, exitCode }, { model }) {
    const json = lastJsonObject(stdout);
    if (exitCode !== 0 || !json || json.is_error === true) {
      return { ok: false, status: json?.api_error_status ?? null, message: firstLine(json?.result || stderr || `exit ${exitCode}`) };
    }
    return {
      ok: true,
      text: typeof json.result === "string" ? json.result.trim() : "",
      structured: json.structured_output ?? null,
      model: answeringModel(json.modelUsage, model),
      usage: usageOf(json.usage),
    };
  },
};
