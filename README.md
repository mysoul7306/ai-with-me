<div align="center">

<img src="assets/icon-1024.png" alt="ai-with-me icon" width="120" />

# ai-with-me

**Your AI agents remember. Walk through the Journey you've shared.**

A personal Journey view of your work with AI coding agents (Claude Code, Codex, Gemini CLI, Antigravity and more),<br />
written by one of them from the session memories that [claude-mem](https://github.com/thedotmack/claude-mem) records.

[![Version](https://img.shields.io/github/package-json/v/mysoul7306/ai-with-me?style=flat-square&color=419BFF&label=version)](package.json)
[![Bun 1.2+](https://img.shields.io/badge/Bun-1.2%2B-14151A?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20WSL2-555555?style=flat-square)](#platform-support)
[![Needs claude-mem 12+](https://img.shields.io/badge/needs-claude--mem%2012%2B-2EA44F?style=flat-square)](https://github.com/thedotmack/claude-mem)
[![MIT license](https://img.shields.io/badge/license-MIT-F4C430?style=flat-square)](LICENSE)

<sub>**English** · [한국어](README.ko.md)</sub>

[Quick Start](#quick-start) • [Agents](#which-agents-show-up) • [Card writer](#which-cli-writes-the-cards) • [How It Works](#how-it-works) • [Estimated Cost](#estimated-cost) • [From claude-with-me](#moving-from-claude-with-me)

<img src="assets/screenshot-top.png" alt="The top of the Journey page with sample data: a clock and the title Claude with Alex, the Claude Today mood line, and the profile card Through My Eyes." width="760" />

<sub>The top of the Journey page, with sample data. The whole page is folded below the list.</sub>

</div>

For those who see their AI not as a mere tool, but as a collaborator.

- 🧭 **Every agent on one page.** Sessions of Claude Code, Codex, Gemini CLI, Antigravity and any other tool claude-mem records sit in one History. Each entry names its agent, and a row of chips narrows the list to one of them.
- 🪞 **Cards written by your AI.** Your profile, the relationship, a shared philosophy, last week's summary, today's mood and a note in its own voice, written by the CLI you choose from what claude-mem recorded (recent session titles and summaries, project names, counts) and refreshed on [a daily and weekly schedule](#refresh-schedule). When several agents did the work, the writer is told which one did what.
- 📜 **A History of your sessions.** Each entry shows its project, the types of work claude-mem observed and, where claude-mem recorded it, the model of the session's last answer. A session claude-mem never summarized is told by the titles of what it observed.
- 🔒 **Only this computer can open it by default.** The claude-mem database is opened read-only, and the server answers local connections only unless you set `host`. To write the cards, your own CLI sends its model what they are made from, including session titles and summaries. Those calls [write text and nothing else](#what-a-generation-call-can-do).
- 💸 **About 85 CLI calls a month.** On a subscription they count toward your plan's usage limits, with [no separate charges](#cost-in-practice).

<details>
<summary><strong>The whole Journey page</strong></summary>

<img src="assets/screenshot.png" alt="The Journey view with sample data: a clock and the title Claude with Alex, the Claude Today mood line, the profile card Through My Eyes, the relationship card Claude With Me, Our Philosophy, last week's summary, a row of agent chips (All, Claude Code, Codex, Gemini CLI, Antigravity) above a History list in which every entry names its agent, the Milestones counters, and a closing note in Claude's voice." width="760" />

</details>

Built with [Claude Code](https://claude.ai/code).

## Quick Start

**Requirements:** [Bun](https://bun.sh) 1.2+, the [claude-mem](https://github.com/thedotmack/claude-mem) plugin 12+ (used at least once), and one of the [CLIs that can write the cards](#which-cli-writes-the-cards), signed in. With Claude Code that is CLI **2.1.302 or newer** on a **Claude Pro/Max subscription or an Anthropic API key**.

```bash
git clone https://github.com/mysoul7306/ai-with-me.git
cd ai-with-me
./scripts/install.sh
```

The installer will:
1. Detect your Bun (mise, Homebrew, `~/.bun`, or `PATH`)
2. Install dependencies (`bun install`)
3. Walk you through configuration (name, role, avatar, port) and list the AI CLIs it found, so you can pick the one that writes your cards
4. Register the service for auto-start. It records the Bun it found and a `PATH` that reaches your CLI (and the Node it runs on), because launchd and systemd start services with a minimal `PATH`. If the port is taken, it says by what and registers nothing.

Open `http://localhost:3000` in your browser (port depends on your config). The server accepts local connections only unless you set `host`.

To look at the page before installing anything, `bun install && bun run demo` serves it with invented data and a stand-in CLI at `http://127.0.0.1:3940`: no claude-mem, no account, no model.

## Which agents show up

ai-with-me shows what claude-mem recorded, so an agent appears once claude-mem is connected to it. The chips above History are built from the database: whatever claude-mem has sessions for is there, under its own name. The chips appear once two or more agents have sessions. With a single agent there are none, and its name is put on the entries only when it is not the agent that writes the cards.

<div align="center">
<img src="assets/screenshot-agents.png" alt="The Journey section with sample data: last week's summary, then a row of chips (All 247, Claude Code 148, Codex 55, Gemini CLI 31, Antigravity 13), then History entries that each name their agent: one by Claude Code with its model, one by Codex marked no summary." width="760" />
</div>

| Agent | Connect claude-mem with | Shown |
|---|---|---|
| Claude Code | the claude-mem plugin | yes |
| Codex CLI | `npx claude-mem install --ide codex-cli`, then approve the hooks in Codex (`/hooks`) | yes |
| Gemini CLI | `npx claude-mem gemini install` | yes |
| Antigravity (`agy`) | `npx claude-mem install --ide antigravity` | yes |
| Cursor, OpenCode, Windsurf, Kiro, Devin | `npx claude-mem install --ide <name>` | yes |
| Kimi | `npx claude-mem kimi install` | yes |
| Copilot CLI, Goose, Roo Code, Warp, Zed, Amp | claude-mem gives these memory search only and records no session | no |

The commands are claude-mem's (17.x); its [platform integration guide](https://docs.claude-mem.ai/platform-integration) has the current list. Three things to know:

- **Terminal or IDE cannot be told apart.** claude-mem stores which tool a session belongs to, not where that tool ran.
- **The model line is mostly a Claude Code thing.** claude-mem fills the model column for Claude Code sessions (13.22 or newer); other agents usually leave it empty, and then the line shows the agent alone.
- **Not every session gets a summary.** Depending on how a tool is connected, claude-mem may record what happened without ever writing the session's summary. Such a session is still listed, told by the titles of its recorded observations and marked `no summary`.

`journey.agents` limits the page to some agents, by the name claude-mem records them under (`["claude", "codex"]`; `claude-code`, `codex-cli`, `gemini-cli` and `agy` are understood too). Empty means every agent. `journey.agentLabels` names an agent the page has no name for.

## Which CLI writes the cards

One CLI is the narrator: it writes every card, in the first person, under its own name (`Claude with Alex`, `Codex with Alex`). Set it with `generator.cli`; the installer asks.

| `generator.cli` | CLI | Oldest version checked | How far it was checked |
|---|---|---|---|
| `claude` (default) | Claude Code CLI | 2.1.302 | With a real account |
| `antigravity` | Antigravity CLI (`agy`) | 1.6.1 | With a real account: answers, structured answers, and what the call is refused |
| `codex` | Codex CLI | 0.179.0 | The real CLI against a stand-in for the API: arguments, output, and what the model is offered. **Not yet run with a real account** |
| `gemini` | Gemini CLI | 0.74.1 | Same as Codex. **Not yet run with a real account** |

The startup log repeats the line for the CLI in use. If a card fails, the reason shows when you hover its error message or stale badge, and it is in the server log.

### What a generation call can do

The prompts carry titles and summaries recorded from other work. A sentence hidden in there must not be able to make the CLI do anything, so every call is cut down to writing text. What that means differs per CLI, and what could not be switched off is listed too:

| CLI | Switched off | What stays |
|---|---|---|
| Claude Code | Every tool, all hooks, MCP servers, the saved transcript, the claude-mem plugin, and attaching a file named as `@path` in the prompt | Your `~/.claude/CLAUDE.md` and rules (the persona), unless `generator.includeUserContext` is `false` |
| Antigravity | Reading and writing files, commands, URLs, downloads and MCP tools (refused by rule for this call only) | Web search, your global rules and hooks, and the conversation in `agy`'s own history |
| Codex | The shell, web search, the image reader, sub-agents, hooks, plugins, apps, memories; your `config.toml` and project instruction files are not read | The CLI still offers its script tool (inside it a patch tool, which the read-only sandbox refuses, a clock, and MCP resource listing with no server configured) and tools to wait and to message or ask the user. Your global `~/.codex/AGENTS.md` is loaded |
| Gemini CLI | Every tool (a policy file that denies them all; an administrator's policy on the machine still ranks above it), extensions, MCP servers | The hooks in your `~/.gemini/settings.json` run, and the CLI saves the conversation under `~/.gemini/tmp` |

Everywhere: the prompt goes in on stdin, never as an argument; the working directory is an empty folder in your user cache (`~/Library/Caches/ai-with-me/cli-cwd` on macOS, `$XDG_CACHE_HOME` or `~/.cache/ai-with-me/cli-cwd` on Linux); claude-mem is told not to record the call; a word that starts with `@` gets a space after it so no CLI reads it as "attach this file"; and a call that runs past `generator.timeoutMs` is ended together with every process it started.

## Platform Support

| OS | Status | Notes |
|---|---|---|
| macOS 13+ | Supported | LaunchAgent auto-start, `.app` wrapper |
| Linux (Ubuntu 20.04+ / Debian 10+) | Supported | Native execution, systemd auto-start |
| Windows 10+ (WSL2) | Supported | Run inside WSL2 recommended |

> **Windows users:** Run **all commands inside the WSL2 terminal**, not in PowerShell or CMD.

<details>
<summary><strong>Configuration reference</strong></summary>

Open `config.json` to customize (see `config.json.example`). Unknown keys, wrong types and out-of-range values are reported as warnings in the startup log; such values fall back to the default. The file is read once at startup, so restart the service after editing it.

| Field | Required | Description | Default |
|-------|:--------:|-------------|---------|
| `userName` | yes | Name displayed on your Journey | none |
| `role` | yes | Role badge | none (installer suggests `"Developer"`) |
| `avatar` | yes | Avatar emoji | none (installer suggests `"🧑‍💻"`) |
| `port` | | Server port (1-65535) | `3000` |
| `host` | | Bind address. Loopback only by default. `"0.0.0.0"` exposes the Journey to your network **with no authentication**. On macOS, with a loopback `host` and a `port` below 1024, the server listens on all interfaces and rejects non-local connections itself (macOS does not let a low port bind to one address without root). With any other `host`, a request is answered only when its Host header is an IP address, `localhost`, the configured `host`, one of this machine's names (hostname, short name, `<name>.local`), or a name in `allowedHosts` | `"127.0.0.1"` |
| `allowedHosts` | | Extra host names the server answers to: a DNS name you gave this machine, or, with a loopback `host`, the name a reverse proxy on this machine forwards (everyone who can reach that proxy then sees the Journey **with no authentication**; add it in the proxy). Write the name only (no scheme, port, path or wildcard) | `[]` |
| `language` | | Journey language (`en` / `ko`) | `"en"` |
| `accentColor` | | Theme color as `#RRGGBB`. **Omit the key and the narrator suggests one** (refreshed weekly) | omitted |
| `journey.historyLimit` | | History entries to display (1-500). Display only: the cards always read the 24 most recent sessions | `20` |
| `journey.agents` | | Agents whose sessions are shown, by the name claude-mem records them under. Empty = every agent | `[]` |
| `journey.agentLabels` | | Display names for agents the page has no name for: `{ "my-tool": "My Tool" }` | `{}` |
| `journey.excludedProjectNames` | | Project names hidden from stats, History, the weekly summary, and the text the cards are generated from (display only, claude-mem still records them). A name also hides `name/...`, which is how claude-mem names sessions opened in a git worktree or submodule of that project | `["observer-sessions"]` |
| `journey.weekStartDay` | | First day of the week for weekly cards and the weekly summary (0=Sun, 1=Mon, ..., 6=Sat) | `1` |
| `generator.cli` | | The CLI that writes the cards: `claude`, `codex`, `gemini` or `antigravity` | `"claude"` |
| `generator.command` | | The executable, as a command on `PATH` or an absolute path (run without a shell: no arguments, no `$VARS`) | the CLI's own name (`claude`, `codex`, `gemini`, `agy`) |
| `generator.modelPriority` | | Models tried in order; fallback only on operational failure (rate limit, timeout, unavailable). `[]` leaves the choice to the CLI. Another CLI's default model names (today Claude Code's `sonnet` and `opus`) are left out with a warning | `["sonnet", "opus"]` for Claude Code, `[]` for the others |
| `generator.timeoutMs` | | Wall-clock limit per CLI call in ms (10000-600000). The call and every process it started are ended on expiry | `120000` |
| `generator.maxConcurrent` | | CLI processes allowed at once (1-8) | `2` |
| `generator.includeUserContext` | | Claude Code only: load your own `~/.claude/CLAUDE.md` and rules into generation calls. This gives the cards your persona, and it is also most of the input tokens. `false` runs the CLI with `--setting-sources project`: your user `settings.json` is skipped too (its `env`, `apiKeyHelper`), the voice turns generic, and a call drops to a few thousand input tokens | `true` |
| `logs.monthlyTruncate` | | Truncate this app's `logs/*.log` once a month, after 05:00 on the 1st. Checked hourly, so a machine that was asleep or off at that time catches up afterwards | `false` |

A `claude` section from claude-with-me (`modelPriority`, `cliPath`, `model`, ...) is still read when there is no `generator` section; the startup log says to rename it.

Two environment variables move things. `AI_WITH_ME_DATA_DIR` is where `config.json` and `cache/` live (the app folder by default) for a server you start yourself (`bun server.js`, the tests, the demo); the installer and the installed service ignore it and always use the app folder. `AWM_BUN` is the Bun the launcher starts first; the installer writes it into the service definition when it did not find Bun through mise.

### claude-mem Integration

These keys concern claude-mem itself. The app finds claude-mem's data the way claude-mem does: `CLAUDE_MEM_DATA_DIR`, then the same key in `~/.claude-mem/settings.json`, then `~/.claude-mem`. The keys that write, write to `settings.json` in that folder at app startup.

| Field | Description | Default |
|-------|-------------|---------|
| `claudeMem.dataDir` | Where claude-mem keeps `claude-mem.db`, when it is none of the places above | absent |
| `claudeMem.disableReadCache` | `true` sets `CLAUDE_MEM_FILE_READ_GATE_ENABLED="false"`, which turns off claude-mem's "File unchanged since last read" gate. `false` leaves claude-mem's value as it is (it does not turn the gate back on) | `false` |
| `claudeMem.excludedProjects` | Directories claude-mem should **not record** at all. Managed only when the key holds a non-empty list; absent, empty or invalid values leave claude-mem's own list untouched. See below | absent |
| `claudeMem.logPruner.enabled` | Enable weekly pruning of claude-mem log files | `false` |
| `claudeMem.logPruner.retentionDays` | Days to retain log files before deletion | `7` |

**`excludedProjects`** is managed only when the key holds a non-empty list of paths. Then every startup writes that list to claude-mem's `CLAUDE_MEM_EXCLUDED_PROJECTS`. Without the key claude-mem's list is simply not managed. An empty list or a wrong type never changes it either, and a warning is logged, because a mistake here would silently re-enable recording of private directories. To clear claude-mem's list, edit that settings file yourself. claude-mem matches each pattern against the whole working directory, so a plain path is written as two patterns, `path` and `path/**`, to cover its subdirectories. Entries containing `*` or `?` are passed through unchanged.

```json
{
  "claudeMem": {
    "disableReadCache": true,
    "excludedProjects": [
      "~/private-project"
    ]
  }
}
```

If you only want to hide a project from the Journey (and keep it in claude-mem), use `journey.excludedProjectNames` instead.

### claude-mem log pruner (opt-in)

Automatically delete old daily log files (`claude-mem-YYYY-MM-DD.log`, judged by the date in the name) in the `logs` folder of claude-mem's data directory. Disabled by default.

```json
{
  "claudeMem": {
    "logPruner": {
      "enabled": true,
      "retentionDays": 7
    }
  }
}
```

When enabled, runs on server startup and once a week, after 05:00 on the day set by `journey.weekStartDay`. The schedule is checked hourly, so a machine that was asleep at 05:00 catches up when it wakes.

</details>

<details>
<summary><strong>Auto-start management</strong></summary>

### macOS (LaunchAgent)

```bash
./scripts/install.sh      # install & start
./scripts/uninstall.sh     # remove
```

The `.app` wrapper (`AI With Me.app`) goes to `/Applications`, or `~/Applications` when `/Applications` is not writable.

| Command | Description |
|---------|-------------|
| `launchctl bootout gui/$(id -u)/com.rok-root.ai-with-me` | Stop |
| `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.rok-root.ai-with-me.plist` | Start |
| `launchctl kickstart -k gui/$(id -u)/com.rok-root.ai-with-me` | Restart |

### Linux (systemd user service)

```bash
./scripts/install.sh      # install & start
./scripts/uninstall.sh     # remove
```

| Command | Description |
|---------|-------------|
| `systemctl --user stop ai-with-me` | Stop |
| `systemctl --user start ai-with-me` | Start |
| `systemctl --user restart ai-with-me` | Restart |
| `tail -f logs/stdout.log` | View logs (the unit appends server output to `logs/`) |

The installer also runs `loginctl enable-linger` so the service starts without a login session. `uninstall.sh` leaves lingering on and tells you how to turn it off.

### Windows (WSL2 + systemd)

Same as Linux if systemd is enabled. Otherwise run `./scripts/launcher.sh` (or `bun server.js`) manually.

> **Tip:** Enable systemd in WSL2: add `[boot] systemd=true` to `/etc/wsl.conf`, then `wsl --shutdown`.

### What the service can see

launchd and systemd do not inherit your shell's environment. The installer therefore writes into the service definition: a `PATH` that reaches Bun and your CLI, `CLAUDE_MEM_DATA_DIR`, and the variable that moves your CLI's own settings folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) when it is set in the shell you install from. A later re-run from a shell without them keeps the values the service already has.

API keys are never copied. If your CLI authenticates with a key from your shell profile (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, ...), the installer names the variable and tells you the service will not see it: sign in with the CLI itself, or put the key where the CLI reads it from its own settings.

### Uninstall

`./scripts/uninstall.sh` removes the service and the `.app` wrapper only. It leaves `config.json`, `cache/`, `logs/`, the CLI working folder in your user cache, and the claude-mem settings this app may have written (`CLAUDE_MEM_EXCLUDED_PROJECTS`, `CLAUDE_MEM_FILE_READ_GATE_ENABLED`), and lists them so you can delete what you no longer need.

</details>

## Moving from claude-with-me

ai-with-me is claude-with-me under a new name, open to every agent. Clone it next to the old folder and run its installer:

```bash
git clone https://github.com/mysoul7306/ai-with-me.git
cd ai-with-me
./scripts/install.sh
```

The installer finds the claude-with-me service and offers two things: to copy its `config.json`, and to replace the service. The old service is only stopped at first; its files are removed once the new server has answered, and if the new one does not come up the old one is started again. The old folder itself is left alone.

What changes:

- **Every agent is shown.** Sessions of other tools that claude-mem already recorded appear in History and in the counts. To keep the page to Claude Code, set `"journey": { "agents": ["claude"] }`.
- **`claude` is now `generator`** in `config.json` (`cliPath` is `command`, and `"cli": "claude"` names the CLI). The old section is still read, with a notice in the startup log.
- **Sessions without a summary are listed**, told by their recorded titles, so the session count can be higher than before.
- **Cards are written again** on the first page load (about nine CLI calls); the old cache is not carried over.
- The service, the app and the cache folder carry the new name (`com.rok-root.ai-with-me`, `AI With Me.app`, `~/Library/Caches/ai-with-me`). The footer note is served at `/api/voice` (it was `/api/claude-voice`).

Past sessions that claude-with-me's own CLI calls left in claude-mem are still recognized and hidden.

## How It Works

```
claude-mem DB ──> Express API ──> your AI's CLI ──> Journey View
  (read-only)     (server.js)     (the narrator)    (index.html)
```

1. **claude-mem** records the sessions of the tools it is connected to into a SQLite DB, each under the tool's name
2. **Server** reads the DB read-only for stats and history, per agent
3. **The narrator's CLI** writes the profile, relationship, philosophy, weekly summary and today's mood from your recent session titles and summaries (cached). Where more than one agent did the work, each line it is given names the agent
4. **Journey View** shows everything in a single page

A session is shown when claude-mem has told something about it: a summary, or at least one observation. A session that is only a prompt is left out. The badge next to each card shows the model that actually answered, or the CLI's name when the CLI does not say.

Calls made by this app's own earlier versions (and by claude-with-me) that claude-mem recorded are recognized by their prompt templates and left out of stats, History and the weekly summary; the startup log shows how many were hidden.

Each History entry shows its project, the types of work claude-mem observed in the session (claude-mem's standard types before any other name, most frequent first), the agent, and the model of the session's last answer where claude-mem recorded one. The types stay on one line: those that do not fit wait behind a `+N` badge, which shows them all when pressed.

### Refresh schedule

Cards are checked when the page loads; nothing is deleted on a timer.

| Card | Refreshed |
|---|---|
| The narrator's voice, its Today line (mood) | Daily, on the first load after 05:00 local time |
| Profile, Relationship, Philosophy, Avatar decor, Accent color (when not set) | Weekly, on the first load after 05:00 on `journey.weekStartDay` |
| Weekly summary | When a new week starts (it covers the previous week) |
| Project emojis | Once per new project |

Changing `language`, `userName`, `role`, `journey.excludedProjectNames`, `journey.agents` or `generator.cli` (and restarting the service) also regenerates the cards. After a `language` change the previous card stays visible, marked as refreshing or stale, until the new one is ready; after any of the others the old cards are no longer shown. Until claude-mem has recorded a first session to tell about (one with a summary or at least one observation, among those the page shows), the profile, relationship, philosophy and voice cards stay empty rather than being written from nothing; the profile, relationship and voice cards also wait until a session shows up in History (a session's first five minutes are skipped). While a new card is being generated, the previous one stays on screen. If generation fails, the previous card is shown with a stale badge and retried after 5 minutes, then 10, 20, 40, and at most every 60 minutes; an open page asks again at that time by itself. Simultaneous requests for the same card share one CLI call.

The launcher resolves Bun at every start (the recorded path, then mise, then `PATH`), so upgrading Bun through mise or `bun upgrade` needs no reinstall.

## Estimated Cost

ai-with-me generates its cards by calling your CLI in its non-interactive mode.

### Model Priority

With Claude Code, Sonnet is tried first; Opus is used as fallback only on **explicit operational failures** (rate limit, timeout, provider unavailable). This default keeps usage comfortably within Claude Pro session/weekly budgets out of the box.

```json
"generator": {
  "cli": "claude",
  "modelPriority": ["sonnet", "opus"]
}
```

If you're on Max (or running via API) and prefer premium quality up front, reorder: `["opus", "sonnet"]`. To force a single model, use one entry. Project emojis are a small classification task, so Sonnet is tried first for them whenever it is in the list.

The other CLIs choose their own default model unless you list model names (`codex`, `gemini`: whatever `-m` accepts; `antigravity`: the names `agy models` prints).

### Calls per month

| Item | Frequency | Calls / month |
|---|---|---|
| The narrator's voice + its Today line | Daily, 2 calls | ~60 |
| Profile, Relationship, Philosophy, Avatar decor (+ Accent color if not set) | Weekly, 4-5 calls | ~20 |
| Weekly summary | Weekly, 1 call | ~4 |
| Project emojis | New projects only | rare |
| **Total** | | **~85** |

Failed calls are retried with the backoff described above. Gemini CLI adds its own small routing requests to each call when no model is named.

### Tokens per call

Input tokens per call are mostly the CLI's own context (its system prompt plus your instruction files and rules), so they scale with the size of your setup. Output is small (a few hundred tokens).

Two measured examples: Claude Code CLI 2.1.355 with Sonnet, in a setup with unusually large rules, took about 74K input tokens per call (most of them read from the prompt cache) and 0.3-0.7K output. Antigravity 1.6.1 took about 13K input and 0.2-0.7K output. Most Claude Code setups use far fewer input tokens.

To see your own numbers, check the server log (`logs/stdout.log` when running as a service):

```
[cards] voice: generated by <model> (tokens in Xk, out Yk)
```

### Cost in Practice

- **A subscription (Claude Pro/Max and the like):** Included in your plan, **no separate charges**. The calls count toward your plan's usage limits like any other use of that CLI.
- **Direct API:** About 85 calls a month at the token counts your log shows, priced by your provider's current list for the model in use. With Claude Code, a smaller `CLAUDE.md` costs proportionally less, and `"includeUserContext": false` leaves only the CLI system prompt and the card prompt itself.

<details>
<summary><strong>Troubleshooting</strong></summary>

| Problem | Solution |
|---------|----------|
| Cards show an error, or `command not found` in the logs | Check `generator.cli` and `generator.command`. The service `PATH` is written at install time, so re-run `./scripts/install.sh` after moving the CLI or its Node |
| Cards fail with an authentication error, but the CLI works in your terminal | The service does not see your shell's environment. An API key exported in your shell profile is not there: sign in with the CLI itself, or put the key in the CLI's own settings. See "What the service can see" |
| Every card fails with "unknown model" or similar | `generator.modelPriority` names a model the CLI in use does not have. Remove the key to let the CLI choose |
| An agent you use is missing from the chips | claude-mem has no session for it. Connect claude-mem to that tool ([Which agents show up](#which-agents-show-up)) and use it once; the startup log also says when `journey.agents` names an agent with no session |
| A session is marked `no summary` | claude-mem recorded what happened in it but wrote no summary; it is told by its recorded titles |
| "claude-mem database not found" | Ensure the claude-mem plugin is installed and used at least once; the app retries every minute. If you moved claude-mem's data with the `CLAUDE_MEM_DATA_DIR` environment variable, run `./scripts/install.sh` from a shell where it is set, so the service gets it too (later re-runs keep the value the service already has), or set `claudeMem.dataDir` |
| "The claude-mem database lacks columns this dashboard needs" | The installed claude-mem is older than 12, or its schema changed. Update the plugin; the server log names the missing columns |
| "The claude-mem database could not be opened" | The reason is in the server log (`[db]` lines); the app retries every minute |
| "Nothing here yet" on the profile, relationship, philosophy or voice card | There is no session to tell about yet: claude-mem has recorded none with a summary or an observation, or `journey.agents` and `journey.excludedProjectNames` hide them all. The cards are generated once one shows up |
| Edited `config.json` but nothing changed | The file is read at startup; restart the service (see Auto-start management) |
| A card shows a stale badge | The last generation failed; the previous result is shown and retried automatically. The reason is in the server log (`[generator]` / `[cards]` lines) |
| The installer stops with "port ... is in use" | Another process holds the port (it names it). Free the port or change `port` in `config.json`, then run the installer again; nothing was registered |
| systemd unavailable in WSL2 | Add `[boot] systemd=true` to `/etc/wsl.conf` |
| Cannot open the Journey from the Windows browser (WSL2) | The server listens on `127.0.0.1` by default, which WSL2 normally forwards to Windows `localhost`. If it does not, set `"host": "0.0.0.0"` and open `http://<IP from hostname -I>:<port>`. This exposes the Journey to your network with no authentication |
| `421` "only answers to localhost" | While `host` is loopback, the server only accepts `localhost` / `127.0.0.1` / `::1` in the Host header. Open it via `localhost`, or change `host`. Behind a reverse proxy on the same machine, add the name it forwards to `allowedHosts`; the dashboard has no authentication of its own, so put it in the proxy |
| `421` "does not answer to this host name" | `host` is not loopback and the page was opened under a name the server does not know. Use the IP address or the machine's hostname, or add the name to `allowedHosts` and restart. The startup log lists the names the server answers to |
| `403` "only accepts local connections" | `host` is loopback and the request came from another device, or from this computer through its LAN address (this happens on macOS with a `port` below 1024, where the server has to listen on all interfaces). Open it via `localhost`, or set `"host": "0.0.0.0"` to allow other devices; there is no authentication |
| "File unchanged since last read" in Claude Code | That is claude-mem's file read gate. Set `claudeMem.disableReadCache` to `true` and restart the service; the app sets `CLAUDE_MEM_FILE_READ_GATE_ENABLED="false"`. To turn the gate back on later, set that key to `"true"` in claude-mem's `settings.json` yourself |
| `unknown key ... is ignored` in the startup log | The key is misspelled or belongs to another version; delete it from `config.json` |

</details>

<details>
<summary><strong>Development</strong></summary>

```bash
bun install
bun run dev      # the server with --watch, on your own config.json
bun run demo     # the page with invented data and a stand-in CLI, port 3940
bun test         # the test suite: no network, no account, no real CLI
```

The tests run the server, the database layer and the four CLI adapters against a small invented claude-mem database and `test/support/fake-cli.js`, a stand-in that answers in each CLI's output format. Adding a CLI that can write the cards is one file in `src/generator/adapters/`; `AGENTS.md` describes the layout.

</details>

## Acknowledgements

Built on [claude-mem](https://github.com/thedotmack/claude-mem) by [@thedotmack](https://github.com/thedotmack), which records the sessions of AI coding tools into a persistent SQLite database. Without claude-mem, there would be no memories to display.

Bundles the [Noto Sans KR](https://fonts.google.com/noto/specimen/Noto+Sans+KR) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) fonts under the SIL Open Font License 1.1 (see [`public/fonts/OFL.txt`](public/fonts/OFL.txt) and [`NOTICE`](NOTICE)).

## License

[MIT](LICENSE)
