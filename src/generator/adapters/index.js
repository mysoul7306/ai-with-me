import claude from "./claude.js";
import codex from "./codex.js";
import gemini from "./gemini.js";
import antigravity from "./antigravity.js";

// One adapter per CLI that can write the cards. Each is plain data plus two
// pure functions, so adding one is a single file:
//
//   id            config.generator.cli value
//   agentId       the id claude-mem records this tool's own sessions under
//                 (src/agents.js); tells the narrator which log lines are its own
//   name          what the narrator is called in the prompts and on the page
//   cliName       the product name, for logs and error texts
//   command       default executable
//   defaultModels models tried in order when config names none ([] = CLI default)
//   lightModel    model tried first for trivial classification, or null
//   minVersion    oldest version the flags were checked against, or null
//   verification  how far the adapter was checked (startup log, README)
//   nativeSchema  true when the CLI enforces a JSON schema itself
//   configDirEnv  environment variables that move the CLI's own settings folder;
//                 the installer carries them into the service definition
//   apiKeyEnv     environment variables the CLI can authenticate with; the
//                 installer only names the ones set in the shell (a service
//                 does not inherit them) and never copies a value
//   invocation({ prompt, model, schema, includeUserContext, cwd })
//                 -> { args, stdin, env, files? }  (files: [{ path, content }] written before the call)
//   parse({ stdout, stderr, exitCode }, { model, schema })
//                 -> { ok: true, text, structured, model, usage: { input, output } | null }
//                  | { ok: false, status, message }
export const adapters = { claude, codex, gemini, antigravity };

export const DEFAULT_GENERATOR = "claude";
