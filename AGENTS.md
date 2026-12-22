# AGENTS.md

Guidance for AI coding agents working in this repository. `CLAUDE.md` imports this file.

## Project Overview

**ai-with-me** - A personal Journey view of your work with AI coding agents.
It reads the sessions that the [claude-mem](https://github.com/thedotmack/claude-mem) plugin records for every tool it is connected to (Claude Code, Codex, Gemini CLI, Antigravity, ...), shows them per agent, and has one of those CLIs (the narrator) write the profile, relationship, philosophy, weekly summary and today's mood.

- **Stack:** Bun 1.2+ (ESM), Express 5 (the only dependency), `bun:sqlite`, vanilla HTML/JS
- **Entry:** `server.js` - Express server + API routes
- **Port / bind:** `config.json` `port` (default 3000) and `host` (default `127.0.0.1`)
- **Version:** `package.json` `version` is the single source (install.sh copies it into the macOS bundle). Bumping it at release time is the maintainer's call.
- **License:** MIT (bundled fonts: SIL OFL 1.1, see `NOTICE`, `public/fonts/OFL.txt`)
- **Formerly:** claude-with-me. Its config section `claude`, its service and its prompt wordings are still recognized (see below).

## Architecture

```
claude-mem DB ──> Express API ──> narrator CLI ──> Journey View
  (read-only)     (server.js)     (src/generator)  (public/index.html)
```

### Source Structure

```
server.js                # Express server, API routes, loopback peer + Host checks, startup log, shutdown
src/
  config.js              # Loads config.json: defaults, type and range checks, unknown-key warnings
  agents.js              # Agent ids (claude-mem's platform_source, normalized), labels, colors
  db.js                  # Reads claude-mem's SQLite DB read-only (stats per agent, journey history)
  cards.js               # Card generators (profile, relationship, philosophy, voice, mood, weekly, ...)
  generator/
    index.js             # One CLI call: isolation env, semaphore, model fallback, failure classes
    process.js           # Runs the CLI in its own process group; timeout ends the whole group
    files.js             # Files an adapter needs on disk, written whole (never truncated in place)
    parse.js             # Reading JSON out of CLI output and out of an answer text
    adapters/            # One file per CLI: claude, codex, gemini, antigravity (+ index.js: the contract)
  text.js                # Lone surrogate sanitize, @mention neutralize, code point safe truncate
  cache.js               # cache/*.json entries, 05:00 boundary freshness, dedupe, backoff
  self-ref.js            # Recognizes this app's own past CLI sessions by prompt template
  claude-mem-settings.js # Finds claude-mem's data dir; syncs its settings.json (read gate, excluded projects)
  i18n.js                # i18n support (en/ko), fills {{aiName}} / {{cliName}} into UI strings
  log-pruner.js          # Opt-in claude-mem log pruning + monthly truncate of logs/ (hourly timer)
public/
  index.html             # SPA Journey view (vanilla JS)
  style.css              # All styles
  favicon.png            # Page icon
  AppIcon.icns           # Copied into the macOS app bundle by the installer
  fonts/                 # Noto Sans KR, JetBrains Mono (OFL 1.1, OFL.txt)
i18n/
  en.json, ko.json       # UI strings, prompt templates, promptParts (agent notes)
  legacy-prompts.json    # Previous prompt wordings, used only by self-ref.js
scripts/
  install.sh             # Install flow (bun install, config.json, LaunchAgent/systemd registration)
  install-*.sh           # Its functions, sourced by install.sh
  uninstall.sh           # Removes the service; leaves config, cache, logs in place
  launcher.sh            # Service entry: bun from $AWM_BUN -> mise -> PATH
test/
  *.test.js              # bun test: no network, no account, no real CLI
  support/               # fake-cli.js (stands in for the four CLIs), mem-db.js, sandbox.js + probe.js,
                         # demo-server.js + demo-db.js (the page with invented data, for screenshots)
assets/                  # Icon and README screenshots (taken from the demo server)
```

## Development

```bash
bun run dev            # bun --watch server.js (restarts the process on change)
bun start              # bun run server.js (production)
bun test               # the whole suite, a few seconds
bun run demo           # the page with invented data and the fake CLI, port 3940
```

Use `--watch`, not `--hot`: hot reload re-runs the listen callback, which registers the hourly timers and the claude-mem settings sync again on every save.

`AI_WITH_ME_DATA_DIR` moves `config.json` and `cache/` out of the app folder; the tests and the demo server use it, so they never touch the real ones. Do the same for any experiment: a server started from the repository with a test `config.json` leaves cards in `cache/` that a later real install would show.

### Configuration

`config.json` (gitignored) - see `config.json.example` and the README configuration table (the table follows `src/config.js`; update both, and `README.ko.md`, together).

Key settings:
- `userName`, `role`, `avatar` - required; the server exits without them
- `host` - `127.0.0.1` by default; `0.0.0.0` exposes the dashboard with no authentication
- `allowedHosts` - extra Host header names accepted
- `journey.agents` - agents shown, by claude-mem's name for them (empty = all); `journey.agentLabels` - display names for unknown ones
- `generator.cli` - the CLI that writes the cards (`claude`, `codex`, `gemini`, `antigravity`); `generator.command` - its executable
- `generator.modelPriority` - models tried in order; fallback only on operational failure. `[]` = the CLI's own default. Default is `["sonnet", "opus"]` for Claude Code and `[]` for the others
- `generator.includeUserContext` - Claude Code only: `false` adds `--setting-sources project` (no user CLAUDE.md, far fewer tokens, no persona)
- `claudeMem.dataDir` - where claude-mem's database is, when not found the usual way
- `claudeMem.disableReadCache` - `true` sets claude-mem's `CLAUDE_MEM_FILE_READ_GATE_ENABLED="false"`
- `claudeMem.excludedProjects` - managed only when the key holds a non-empty list; plain paths become `path` + `path/**`
- A `claude` section (claude-with-me) is read when there is no `generator` section, with a notice

## Conventions

- **ESM only** - `import/export`, no `require()`
- **Immutability** - Create new objects instead of mutating existing ones
- **Small files** - a few hundred lines; functions under 50
- **English** in code, comments, UI strings and logs. Comments say why, without emojis
- **Tests** - `bun test` must stay green. A bug fix comes with a test that fails without it. Tests assert on real effects (what the fake CLI recorded, what the server answered), not on mocks of our own modules
- **Commit message:** `<type>: <description>` (feat, fix, refactor, docs, test, chore)
- **Branch:** `feat/`, `fix/`, `refactor/`, `chore/` prefix - no direct commits to develop/main
- **Git flow:** feature branch -> develop (merge --no-ff) -> main (PR)
- **Authorship:** the author is the handle `rok_root`. No AI name as author or co-author, no `Co-Authored-By` trailer
- **Changing a prompt in `i18n/en.json` or `i18n/ko.json`:** append the previous text to `i18n/legacy-prompts.json` (`file`, `key`, `commit`, `template`). `self-ref.js` matches past sessions against current and legacy templates exactly; a wording that is dropped from both makes its old self-referential sessions show up as user work again. A session whose stored prompt was cut short still matches only when the last placeholder in the template is `{{taskLog}}` or `{{projects}}`.

## Key Behaviors

- **Agents (`src/agents.js`):** an agent id is claude-mem's `sdk_sessions.platform_source`, lowercased, with a small alias table (`gemini-cli` -> `gemini`, `antigravity-cli` -> `antigravity`, and the names a person writes in config such as `claude-code`, `agy`). An empty source is `claude`, as claude-mem reads it. The same table builds the SQL expression, so a row and a configured name always land on the same id. Unknown tools appear under their own name with a title-cased label and a color picked from the name. claude-mem records which tool a session belongs to, not whether it ran in a terminal or an IDE.
- **Which sessions are told (`src/db.js`):** a session is shown when it has a summary row or at least one observation. Without a finished summary it is told by its first observation titles and marked `summarized: false`. Only-a-prompt sessions are left out. `started_at_epoch` below 1e11 is read as seconds (some writers store seconds). Stats count observations per session first and are memoized for 15 seconds; History picks the sessions first and reads summaries for those ids only (joining summaries in one statement sorted every summary row on each poll).
- **The narrator:** the generator's CLI writes every card under its own name (`adapter.name`). Prompts carry `{{aiName}}`; when sessions of other agents are in the material, each log line is tagged with its agent and `{{agentsNote}}` explains who is who. With only the narrator's own sessions the prompt has no tags and no note.
- **Adapters (`src/generator/adapters/`):** plain data plus `invocation()` and `parse()`; the contract is the comment in `index.js`. The prompt always goes in on stdin. `nativeSchema: false` means the JSON object is read out of the answer text (`parse.js`), so those cards rely on their `validate()` in `cards.js`. Each adapter's head comment says what was measured and how; `verification` is shown in the startup log and the README table. Keep those honest: "measured against a stand-in API" is not "run with a real account".
- **A generation call can only write text.** The prompts carry titles and summaries recorded from other work, so the call must not be able to act on a sentence hidden in them. Per CLI: Claude Code `--tools ""`, hooks off, `--strict-mcp-config`, no transcript, `CLAUDE_CODE_DISABLE_ATTACHMENTS`; Codex `--sandbox read-only --no-subagents` plus the `--disable` list and `web_search="disabled"`; Gemini a policy file that denies every tool; Antigravity deny rules for files, commands, URLs and MCP as session settings. `neutralizeMentions()` puts a space after an `@` (or a run of them) that starts a word, because Claude Code attaches a file named as `@path` even with no tools. cwd is an empty app folder under the user cache dir (`~/Library/Caches/ai-with-me/cli-cwd` or `$XDG_CACHE_HOME`). claude-mem is told not to record the call (`CLAUDE_MEM_DISABLE_*`). When changing an adapter's arguments, measure again what the model is offered; a flag being accepted says nothing about that.
- **Process handling (`src/generator/process.js`):** the CLI runs in its own process group. A timeout ends the whole group (a launcher CLI would otherwise leave the real process running). A CLI that exited but left a process holding its output is waited for two seconds, then its result is taken as it is. `server.js` ends running calls on SIGTERM/SIGINT/SIGHUP, because a process in another group does not end with the server; a group that was told to end stays listed until its KILL went out, so a shutdown inside those five seconds still reaches it.
- **Lone surrogate sanitize:** every prompt, every text result and every string inside a structured result passes `sanitizeSurrogates()` at the generator boundary (a split emoji pair makes the API reject the whole request with 400). Use `truncateText()` (code point safe) when shortening text that goes into a prompt. Card prompts read the 24 most recent sessions (`TASK_LOG_ENTRIES`), independent of `journey.historyLimit`; the weekly summary prompt is capped at 60000 characters.
- **Self-referential sessions:** sessions that this app's (or claude-with-me's) own CLI calls left in claude-mem before the isolation are recognized by `src/self-ref.js` and excluded from stats, History, and the weekly summary (count in the startup log).
- **Caching (`src/cache.js`):** `cache/<type>.json`, never deleted on a timer. Fresh = generated after the latest 05:00 boundary (daily: voice, mood) or the latest `weekStartDay` 05:00 boundary (weekly: profile, relationship, philosophy, avatar decor, accent color); the weekly summary is keyed by last week's date range, project emojis never expire. On failure the previous entry is served with `stale`; concurrent requests for one type share one generation; retries back off 5 min doubling to 60 min. Each entry carries the language and a fingerprint of `userName`, `role`, `journey.excludedProjectNames`, `journey.agents` and `generator.cli`; an entry written under another fingerprint is treated as absent, while an entry in another language is only stale. With no told session in the DB the profile, relationship, philosophy and voice cards answer `{ empty: true, reason: "no_sessions" }` without calling the CLI.
- **DB:** Accesses claude-mem's SQLite DB in **read-only** mode - never writes to it. `dbStatus()` reports why the DB is unusable as `kind` (`missing`, `schema`, `open`). A hidden project name also hides `name/...` (claude-mem's names for worktree and submodule sessions). `model` comes from the optional column `sdk_sessions.observed_model`; claude-mem fills it for Claude Code sessions only, so other agents' rows usually have none.
- **API:** `/api/journey?agent=<id>` narrows History to one agent and always lists `agents` (id, label, color, sessions) for the chips; `/api/config` carries `narrator { id, name, agentId }`; the footer note is `/api/voice`.
- **claude-mem settings sync:** on startup, `src/claude-mem-settings.js` does one read-modify-write of `settings.json` in claude-mem's data directory (atomic rename). The data directory is `claudeMem.dataDir`, then `CLAUDE_MEM_DATA_DIR`, then the same key in `~/.claude-mem/settings.json`, then `~/.claude-mem`. install.sh writes `CLAUDE_MEM_DATA_DIR` and the chosen CLI's settings-folder variable into the service definition, because launchd and systemd do not inherit the shell environment; API keys are named in a warning and never copied. Without `claudeMem.excludedProjects` in config.json the sync never touches `CLAUDE_MEM_EXCLUDED_PROJECTS`.
- **Network:** binds `config.host` (default `127.0.0.1`). While `host` is loopback: non-loopback peers get 403, and a Host header that is neither a loopback name nor in `allowedHosts` gets 421 (DNS rebinding guard). A port below 1024 cannot bind to one address without root on macOS (EACCES), so on macOS those ports listen on the wildcard address and rely on the peer check. Test listen changes on a port below 1024 too. While `host` is not loopback, the Host header must be an IP address, `localhost`, the configured host, one of this machine's names, or a name in `allowedHosts`; anything else gets 421.
- **Log pruning:** Opt-in weekly cleanup of claude-mem's daily logs via `config.claudeMem.logPruner`; opt-in monthly truncate of this app's `logs/` via `config.logs.monthlyTruncate`. Both run from an hourly timer that asks whether the boundary has passed since the last run, so a machine that slept through it catches up.
