<div align="center">

<img src="assets/icon-1024.png" alt="ai-with-me 아이콘" width="120" />

# ai-with-me

**AI 는 기억합니다. 함께 걸어온 여정을 펼쳐 보세요.**

AI 코딩 agent (Claude Code, Codex, Gemini CLI, Antigravity 등) 와 함께한 작업을 펼쳐 보는 개인 Journey 화면입니다.<br />
[claude-mem](https://github.com/thedotmack/claude-mem) 이 기록한 세션 메모리를 바탕으로 그 가운데 하나가 직접 씁니다.

[![Version](https://img.shields.io/github/package-json/v/mysoul7306/ai-with-me?style=flat-square&color=419BFF&label=version)](package.json)
[![Bun 1.2+](https://img.shields.io/badge/Bun-1.2%2B-14151A?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20WSL2-555555?style=flat-square)](#플랫폼-지원)
[![Needs claude-mem 12+](https://img.shields.io/badge/needs-claude--mem%2012%2B-2EA44F?style=flat-square)](https://github.com/thedotmack/claude-mem)
[![MIT license](https://img.shields.io/badge/license-MIT-F4C430?style=flat-square)](LICENSE)

<sub>[English](README.md) · **한국어**</sub>

[빠른 시작](#빠른-시작) • [Agent](#어떤-agent-가-보이나요) • [카드를 쓰는 CLI](#어떤-cli-가-카드를-쓰나요) • [작동 방식](#작동-방식) • [예상 비용](#예상-비용) • [claude-with-me 에서](#claude-with-me-에서-옮겨-오기)

<img src="assets/screenshot-top.png" alt="표본 데이터로 채운 Journey 화면 윗부분: 시계와 Claude with Alex 제목, Claude Today 한 줄, 프로필 카드 Through My Eyes." width="760" />

<sub>Journey 화면 윗부분 (표본 데이터). 화면 전체는 아래 목록 뒤에 접어 두었습니다.</sub>

</div>

AI 를 단순 도구가 아닌 동료로 바라보는 당신을 위한 프로젝트입니다.

- 🧭 **모든 agent 를 한 화면에.** Claude Code, Codex, Gemini CLI, Antigravity 를 비롯해 claude-mem 이 기록하는 도구의 세션이 하나의 History 에 모입니다. 항목마다 어느 agent 인지 적히고, chip 줄로 한 agent 만 골라 볼 수 있습니다.
- 🪞 **AI 가 쓰는 카드.** 프로필, 관계, 함께 만든 철학, 지난주 요약, 오늘의 mood, 자기 목소리로 쓴 한마디를, 고른 CLI 가 claude-mem 기록 (최근 세션 제목과 요약, 프로젝트 이름, 횟수) 에서 만들고 [매일, 매주](#갱신-주기) 새로 씁니다. 여러 agent 가 일한 경우에는 누가 무엇을 했는지도 함께 전달됩니다.
- 📜 **세션 History.** 항목마다 프로젝트, claude-mem 이 관찰한 작업 종류, 그리고 claude-mem 이 기록한 경우 그 세션 마지막 답변의 model 이 보입니다. claude-mem 이 요약을 쓰지 않은 세션은 관찰 기록의 제목으로 보여 줍니다.
- 🔒 **기본은 이 컴퓨터에서만 열립니다.** claude-mem DB 는 읽기 전용으로 열고, `host` 를 바꾸지 않으면 서버는 로컬 연결만 받습니다. 카드를 쓸 때는 세션 제목과 요약을 비롯한 재료가 내 CLI 를 거쳐 그 model 로 전달됩니다. 이 호출은 [글을 쓰는 일만](#생성-호출이-할-수-있는-일) 합니다.
- 💸 **한 달에 CLI 호출 약 85 번.** 구독이면 플랜 사용량 한도에 포함되고 [별도 과금이 없습니다](#실제-비용).

<details>
<summary><strong>Journey 화면 전체</strong></summary>

<img src="assets/screenshot.png" alt="표본 데이터로 채운 Journey 화면: 시계와 Claude with Alex 제목, Claude Today 한 줄, 프로필 카드 Through My Eyes, 관계 카드 Claude With Me, Our Philosophy, 지난주 요약, agent chip 줄 (All, Claude Code, Codex, Gemini CLI, Antigravity) 과 항목마다 agent 가 적힌 History 목록, Milestones 숫자, Claude 의 목소리로 쓴 맺음말." width="760" />

</details>

[Claude Code](https://claude.ai/code) 로 만들었습니다.

## 빠른 시작

**필수:** [Bun](https://bun.sh) 1.2+, [claude-mem](https://github.com/thedotmack/claude-mem) 플러그인 12 이상 (최소 1회 사용), 그리고 [카드를 쓸 수 있는 CLI](#어떤-cli-가-카드를-쓰나요) 가운데 하나 (로그인된 상태). Claude Code 라면 CLI **2.1.302 이상** 과 **Claude Pro/Max 구독 또는 Anthropic API 키** 입니다.

```bash
git clone https://github.com/mysoul7306/ai-with-me.git
cd ai-with-me
./scripts/install.sh
```

설치 스크립트가 다음을 순서대로 진행합니다:
1. Bun 탐지 (mise, Homebrew, `~/.bun`, 또는 `PATH`)
2. 의존성 설치 (`bun install`)
3. 대화형 설정 (이름, 역할, 아바타, 포트). 이 컴퓨터에서 찾은 AI CLI 를 보여 주고 카드를 쓸 것을 고르게 합니다
4. 자동 시작 서비스 등록. launchd 와 systemd 는 최소한의 `PATH` 로 서비스를 띄우기 때문에, 찾은 Bun 경로와 CLI (및 CLI 가 쓰는 Node) 에 닿는 `PATH` 를 함께 기록합니다. 포트를 다른 프로그램이 쓰고 있으면 누가 쓰는지 알리고 아무것도 등록하지 않습니다.

브라우저에서 `http://localhost:3000` 접속 (포트는 설정에 따라 다름). `host` 를 바꾸지 않으면 서버는 로컬 연결만 받습니다.

설치 전에 화면부터 보고 싶다면 `bun install && bun run demo` 를 실행하세요. 지어낸 데이터와 가짜 CLI 로 `http://127.0.0.1:3940` 에 화면을 띄웁니다. claude-mem, 계정, model 이 필요 없습니다.

## 어떤 agent 가 보이나요

ai-with-me 는 claude-mem 이 기록한 것을 보여 줍니다. 그래서 claude-mem 을 연결한 agent 가 화면에 나옵니다. History 위의 chip 은 DB 에서 만들어지므로, claude-mem 에 세션이 있는 도구는 그 이름 그대로 나타납니다. chip 은 세션이 있는 agent 가 둘 이상일 때 나옵니다. agent 가 하나뿐이면 chip 이 없고, 그 agent 가 카드를 쓰는 agent 가 아닐 때만 항목에 이름이 붙습니다.

<div align="center">
<img src="assets/screenshot-agents.png" alt="표본 데이터로 채운 Journey 구역: 지난주 요약, 그 아래 chip 줄 (All 247, Claude Code 148, Codex 55, Gemini CLI 31, Antigravity 13), 그 아래 항목마다 agent 가 적힌 History. Claude Code 항목에는 model 이, Codex 항목에는 no summary 표시가 있음." width="760" />
</div>

| Agent | claude-mem 연결 방법 | 표시 |
|---|---|---|
| Claude Code | claude-mem 플러그인 | 됨 |
| Codex CLI | `npx claude-mem install --ide codex-cli` 뒤에 Codex 안에서 hook 승인 (`/hooks`) | 됨 |
| Gemini CLI | `npx claude-mem gemini install` | 됨 |
| Antigravity (`agy`) | `npx claude-mem install --ide antigravity` | 됨 |
| Cursor, OpenCode, Windsurf, Kiro, Devin | `npx claude-mem install --ide <이름>` | 됨 |
| Kimi | `npx claude-mem kimi install` | 됨 |
| Copilot CLI, Goose, Roo Code, Warp, Zed, Amp | claude-mem 이 메모리 검색만 제공하고 세션은 기록하지 않음 | 안 됨 |

명령은 claude-mem (17.x) 의 것입니다. 최신 목록은 claude-mem 의 [platform integration 안내](https://docs.claude-mem.ai/platform-integration) 를 보세요. 알아 둘 것 세 가지:

- **터미널에서 돌렸는지 IDE 에서 돌렸는지는 가릴 수 없습니다.** claude-mem 은 세션이 어느 도구의 것인지만 기록하고, 그 도구가 어디서 실행됐는지는 기록하지 않습니다.
- **model 줄은 거의 Claude Code 의 것입니다.** claude-mem 은 Claude Code 세션 (13.22 이상) 에만 model 을 채우고, 다른 agent 는 대개 비워 둡니다. 그때는 agent 이름만 보입니다.
- **모든 세션에 요약이 붙지는 않습니다.** 도구를 연결한 방식에 따라 claude-mem 이 무슨 일이 있었는지는 기록하면서 세션 요약은 쓰지 않을 수 있습니다. 그런 세션도 목록에 나오고, 관찰 기록의 제목으로 보여 주며 `no summary` 표시가 붙습니다.

`journey.agents` 로 일부 agent 만 보이게 할 수 있습니다. claude-mem 이 기록하는 이름을 적습니다 (`["claude", "codex"]`. `claude-code`, `codex-cli`, `gemini-cli`, `agy` 도 알아듣습니다). 비워 두면 모든 agent 입니다. `journey.agentLabels` 는 화면이 이름을 모르는 agent 에 표시 이름을 붙입니다.

## 어떤 CLI 가 카드를 쓰나요

CLI 하나가 화자 (narrator) 입니다. 모든 카드를 1 인칭으로, 자기 이름으로 씁니다 (`Claude with Alex`, `Codex with Alex`). `generator.cli` 로 정하고, 설치 스크립트가 물어봅니다.

| `generator.cli` | CLI | 확인한 가장 낮은 버전 | 어디까지 확인했나 |
|---|---|---|---|
| `claude` (기본) | Claude Code CLI | 2.1.302 | 실제 계정으로 확인 |
| `antigravity` | Antigravity CLI (`agy`) | 1.6.1 | 실제 계정으로 확인: 답, 구조화된 답, 호출이 거절당하는 것 |
| `codex` | Codex CLI | 0.179.0 | 진짜 CLI 를 가짜 API 에 붙여 확인: 인자, 출력, model 에게 주어지는 것. **실제 계정으로는 아직 돌려 보지 않았습니다** |
| `gemini` | Gemini CLI | 0.74.1 | Codex 와 같습니다. **실제 계정으로는 아직 돌려 보지 않았습니다** |

시작 로그에 지금 쓰는 CLI 의 확인 수준이 한 줄로 나옵니다. 카드가 실패하면 오류 문구나 stale 배지에 마우스를 올렸을 때 이유가 보이고, 서버 로그에도 나옵니다.

### 생성 호출이 할 수 있는 일

프롬프트에는 다른 작업에서 기록된 제목과 요약이 실립니다. 거기 숨은 문장이 CLI 에게 무엇이든 시킬 수 있어서는 안 되므로, 모든 호출을 글 쓰기만 하도록 줄였습니다. 줄이는 방법은 CLI 마다 다르고, 끌 수 없었던 것도 같이 적습니다:

| CLI | 끈 것 | 남는 것 |
|---|---|---|
| Claude Code | 모든 도구, 모든 hook, MCP 서버, transcript 저장, claude-mem 플러그인, 프롬프트에 `@경로` 로 적힌 파일을 첨부하는 기능 | 내 `~/.claude/CLAUDE.md` 와 rules (persona). `generator.includeUserContext` 가 `false` 면 이것도 빠집니다 |
| Antigravity | 파일 읽기와 쓰기, 명령 실행, URL, 내려받기, MCP 도구 (이 호출에만 거는 규칙으로 거절) | 웹 검색, 내 전역 rules 와 hook, `agy` 자체 기록에 남는 대화 |
| Codex | shell, 웹 검색, 이미지 읽기, sub-agent, hook, plugin, app, memory. 내 `config.toml` 과 프로젝트 지시 파일은 읽지 않습니다 | CLI 가 script 도구 (그 안의 patch 도구는 read-only sandbox 가 거절합니다. 그 밖에 시계, 서버가 설정되지 않은 MCP resource 목록) 와 기다리기, 사용자에게 알리거나 묻기 도구는 여전히 내놓습니다. 전역 `~/.codex/AGENTS.md` 는 읽힙니다 |
| Gemini CLI | 모든 도구 (전부 거절하는 policy 파일. 그 컴퓨터에 관리자 policy 가 있으면 그쪽이 우선합니다), extension, MCP 서버 | 내 `~/.gemini/settings.json` 의 hook 은 실행되고, CLI 가 대화를 `~/.gemini/tmp` 아래에 저장합니다 |

공통: 프롬프트는 인자가 아니라 stdin 으로 들어갑니다. 작업 폴더는 사용자 캐시 아래의 빈 폴더입니다 (macOS 는 `~/Library/Caches/ai-with-me/cli-cwd`, Linux 는 `$XDG_CACHE_HOME` 또는 `~/.cache/ai-with-me/cli-cwd`). claude-mem 에는 이 호출을 기록하지 말라고 알립니다. `@` 로 시작하는 낱말은 뒤에 공백을 넣어 어느 CLI 도 [이 파일을 첨부하라] 로 읽지 못하게 합니다. `generator.timeoutMs` 를 넘긴 호출은 그 호출이 띄운 process 전부와 함께 끝냅니다.

## 플랫폼 지원

| OS | 상태 | 비고 |
|---|---|---|
| macOS 13+ | 지원 | LaunchAgent 자동 시작, `.app` wrapper |
| Linux (Ubuntu 20.04+ / Debian 10+) | 지원 | 네이티브 실행, systemd 자동 시작 |
| Windows 10+ (WSL2) | 지원 | WSL2 내부에서 실행 권장 |

> **Windows 사용자:** **WSL2 터미널 내부에서 모든 명령어를 실행**하세요.

<details>
<summary><strong>설정 상세</strong></summary>

`config.json` 을 열어 본인에 맞게 수정합니다 (`config.json.example` 참고). 모르는 키, 형식이 틀린 값, 범위를 벗어난 값은 시작 로그에 경고로 나오고, 그런 값은 기본값으로 돌아갑니다. 이 파일은 시작할 때 한 번만 읽으므로, 고친 뒤에는 서비스를 재시작하세요.

| 필드 | 필수 | 설명 | 기본값 |
|------|:----:|------|--------|
| `userName` | 예 | Journey 에 표시될 이름 | 없음 |
| `role` | 예 | 역할 뱃지 | 없음 (설치 스크립트가 `"Developer"` 제안) |
| `avatar` | 예 | 아바타 이모지 | 없음 (설치 스크립트가 `"🧑‍💻"` 제안) |
| `port` | | 서버 포트 (1-65535) | `3000` |
| `host` | | 바인드 주소. 기본은 loopback 전용입니다. `"0.0.0.0"` 은 Journey 를 **인증 없이** 네트워크에 노출합니다. macOS 에서 `host` 가 loopback 이고 `port` 가 1024 미만이면 서버는 모든 인터페이스에서 듣고 로컬이 아닌 연결을 직접 거절합니다 (macOS 는 root 없이 낮은 포트를 한 주소에만 바인드하지 못합니다). 그 밖의 `host` 에서는 Host 헤더가 IP 주소, `localhost`, 설정한 `host`, 이 컴퓨터의 이름 (hostname, 짧은 이름, `<이름>.local`), `allowedHosts` 의 이름 가운데 하나일 때만 응답합니다 | `"127.0.0.1"` |
| `allowedHosts` | | 서버가 추가로 응답할 host 이름: 이 컴퓨터에 붙인 DNS 이름, 또는 `host` 가 loopback 일 때 같은 컴퓨터의 reverse proxy 가 넘겨 주는 이름 (그 proxy 에 닿는 사람은 누구나 **인증 없이** Journey 를 봅니다. 인증은 proxy 에 두세요). 이름만 적습니다 (scheme, 포트, 경로, wildcard 없이) | `[]` |
| `language` | | Journey 언어 (`en` / `ko`) | `"en"` |
| `accentColor` | | `#RRGGBB` 형식의 테마 색. **키를 빼면 화자가 제안합니다** (매주 갱신) | 없음 |
| `journey.historyLimit` | | History 에 표시할 항목 수 (1-500). 표시 전용: 카드는 늘 최근 24 세션을 읽습니다 | `20` |
| `journey.agents` | | 세션을 보여 줄 agent. claude-mem 이 기록하는 이름으로 적습니다. 비우면 모든 agent | `[]` |
| `journey.agentLabels` | | 화면이 이름을 모르는 agent 의 표시 이름: `{ "my-tool": "My Tool" }` | `{}` |
| `journey.excludedProjectNames` | | 통계, History, 주간 요약, 카드 생성에 쓰는 글에서 숨길 프로젝트 이름 (표시만 숨기고 claude-mem 은 계속 기록합니다). 이름 하나는 `이름/...` 도 숨깁니다. claude-mem 이 그 프로젝트의 git worktree 나 submodule 에서 연 세션에 붙이는 이름입니다 | `["observer-sessions"]` |
| `journey.weekStartDay` | | 주간 카드와 주간 요약의 한 주 시작 요일 (0=일, 1=월, ..., 6=토) | `1` |
| `generator.cli` | | 카드를 쓰는 CLI: `claude`, `codex`, `gemini`, `antigravity` | `"claude"` |
| `generator.command` | | 실행 파일. `PATH` 의 명령 이름이나 절대 경로 (shell 없이 실행하므로 인자나 `$VARS` 는 안 됩니다) | CLI 의 이름 (`claude`, `codex`, `gemini`, `agy`) |
| `generator.modelPriority` | | 순서대로 시도할 model. 다음 것으로 넘어가는 것은 운영 실패 (rate limit, timeout, unavailable) 때뿐입니다. `[]` 는 CLI 에 맡깁니다. 다른 CLI 의 기본 model 이름 (지금은 Claude Code 의 `sonnet`, `opus`) 은 경고와 함께 빠집니다 | Claude Code 는 `["sonnet", "opus"]`, 나머지는 `[]` |
| `generator.timeoutMs` | | CLI 호출 하나의 시간 제한 (ms, 10000-600000). 넘기면 호출과 그 호출이 띄운 process 를 전부 끝냅니다 | `120000` |
| `generator.maxConcurrent` | | 동시에 도는 CLI process 수 (1-8) | `2` |
| `generator.includeUserContext` | | Claude Code 전용: 내 `~/.claude/CLAUDE.md` 와 rules 를 생성 호출에 싣습니다. 카드에 내 persona 가 담기는 이유이자 입력 토큰의 대부분입니다. `false` 면 CLI 를 `--setting-sources project` 로 실행합니다: 사용자 `settings.json` 도 건너뛰고 (그 안의 `env`, `apiKeyHelper`), 목소리가 일반적이 되고, 호출당 입력이 수천 토큰으로 줄어듭니다 | `true` |
| `logs.monthlyTruncate` | | 이 앱의 `logs/*.log` 를 한 달에 한 번, 1 일 05:00 이후에 비웁니다. 매시간 확인하므로 그 시각에 꺼져 있던 컴퓨터도 나중에 따라잡습니다 | `false` |

claude-with-me 의 `claude` 절 (`modelPriority`, `cliPath`, `model` 등) 은 `generator` 절이 없을 때 그대로 읽습니다. 시작 로그가 이름을 바꾸라고 알려 줍니다.

환경변수 둘이 자리를 옮깁니다. `AI_WITH_ME_DATA_DIR` 은 직접 띄우는 서버 (`bun server.js`, 테스트, demo) 가 `config.json` 과 `cache/` 를 두는 곳입니다 (기본은 앱 폴더). 설치 스크립트와 설치된 서비스는 이 변수를 보지 않고 늘 앱 폴더를 씁니다. `AWM_BUN` 은 launcher 가 가장 먼저 쓰는 Bun 이고, 설치 스크립트가 Bun 을 mise 로 찾지 못했을 때 서비스 정의에 적어 넣습니다.

### claude-mem 연동

claude-mem 자체에 관한 키입니다. 앱은 claude-mem 과 같은 순서로 claude-mem 의 데이터를 찾습니다: `CLAUDE_MEM_DATA_DIR`, `~/.claude-mem/settings.json` 의 같은 키, `~/.claude-mem`. 쓰는 키는 앱이 시작할 때 그 폴더의 `settings.json` 에 씁니다.

| 필드 | 설명 | 기본값 |
|------|------|--------|
| `claudeMem.dataDir` | claude-mem 이 `claude-mem.db` 를 두는 곳. 위의 어느 자리도 아닐 때 적습니다 | 없음 |
| `claudeMem.disableReadCache` | `true` 면 `CLAUDE_MEM_FILE_READ_GATE_ENABLED="false"` 로 설정해 claude-mem 의 "File unchanged since last read" gate 를 끕니다. `false` 는 claude-mem 의 값을 그대로 둡니다 (gate 를 다시 켜지 않습니다) | `false` |
| `claudeMem.excludedProjects` | claude-mem 이 **아예 기록하지 않을** 디렉토리. 키에 비어 있지 않은 목록이 있을 때만 관리합니다. 없거나 비었거나 형식이 틀리면 claude-mem 의 목록을 건드리지 않습니다. 아래 참고 | 없음 |
| `claudeMem.logPruner.enabled` | claude-mem 로그 파일의 주간 정리 켜기 | `false` |
| `claudeMem.logPruner.retentionDays` | 로그 파일을 지우기 전에 보관할 일수 | `7` |

**`excludedProjects`** 는 키에 비어 있지 않은 경로 목록이 있을 때만 관리합니다. 그때는 시작할 때마다 그 목록을 claude-mem 의 `CLAUDE_MEM_EXCLUDED_PROJECTS` 에 씁니다. 키가 없으면 claude-mem 의 목록을 관리하지 않습니다. 목록이 비었거나 형식이 틀려도 그 목록을 바꾸지 않고 경고를 남깁니다. 여기서 실수하면 비공개 디렉토리의 기록이 조용히 다시 켜지기 때문입니다. claude-mem 의 목록을 비우려면 그 설정 파일을 직접 고치세요. claude-mem 은 패턴을 작업 디렉토리 전체와 맞춰 보므로, 평범한 경로는 하위 디렉토리까지 덮도록 `경로` 와 `경로/**` 두 패턴으로 씁니다. `*` 나 `?` 가 든 항목은 그대로 넘깁니다.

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

프로젝트를 Journey 에서만 숨기고 claude-mem 기록은 유지하려면 `journey.excludedProjectNames` 를 쓰세요.

### claude-mem 로그 정리 (선택)

claude-mem 데이터 폴더의 `logs` 에 있는 오래된 일별 로그 파일 (`claude-mem-YYYY-MM-DD.log`, 이름의 날짜로 판단) 을 자동으로 지웁니다. 기본은 꺼져 있습니다.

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

켜면 서버 시작 때와 매주 한 번, `journey.weekStartDay` 요일 05:00 이후에 실행됩니다. 일정은 매시간 확인하므로 05:00 에 잠들어 있던 컴퓨터도 깨어난 뒤 따라잡습니다.

</details>

<details>
<summary><strong>자동 시작 관리</strong></summary>

### macOS (LaunchAgent)

```bash
./scripts/install.sh      # 설치 및 시작
./scripts/uninstall.sh     # 제거
```

`.app` wrapper (`AI With Me.app`) 는 `/Applications` 에, 거기에 쓸 수 없으면 `~/Applications` 에 만들어집니다.

| 명령 | 설명 |
|------|------|
| `launchctl bootout gui/$(id -u)/com.rok-root.ai-with-me` | 중지 |
| `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.rok-root.ai-with-me.plist` | 시작 |
| `launchctl kickstart -k gui/$(id -u)/com.rok-root.ai-with-me` | 재시작 |

### Linux (systemd user service)

```bash
./scripts/install.sh      # 설치 및 시작
./scripts/uninstall.sh     # 제거
```

| 명령 | 설명 |
|------|------|
| `systemctl --user stop ai-with-me` | 중지 |
| `systemctl --user start ai-with-me` | 시작 |
| `systemctl --user restart ai-with-me` | 재시작 |
| `tail -f logs/stdout.log` | 로그 보기 (unit 이 서버 출력을 `logs/` 에 이어 씁니다) |

설치 스크립트는 로그인 세션 없이도 서비스가 시작되도록 `loginctl enable-linger` 도 실행합니다. `uninstall.sh` 는 linger 를 켜 둔 채로 두고 끄는 방법을 알려 줍니다.

### Windows (WSL2 + systemd)

systemd 가 켜져 있으면 Linux 와 같습니다. 아니면 `./scripts/launcher.sh` (또는 `bun server.js`) 를 직접 실행하세요.

> **Tip:** WSL2 에서 systemd 켜기: `/etc/wsl.conf` 에 `[boot] systemd=true` 를 넣고 `wsl --shutdown`.

### 서비스가 볼 수 있는 것

launchd 와 systemd 는 shell 의 환경을 물려받지 않습니다. 그래서 설치 스크립트가 서비스 정의에 직접 적습니다: Bun 과 CLI 에 닿는 `PATH`, `CLAUDE_MEM_DATA_DIR`, 그리고 CLI 의 설정 폴더를 옮기는 변수 (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) 가 설치하는 shell 에 설정돼 있으면 그 값. 나중에 그 변수가 없는 shell 에서 다시 실행해도 서비스가 이미 가진 값은 유지됩니다.

API 키는 옮기지 않습니다. CLI 가 shell 프로파일의 키 (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` 등) 로 인증한다면, 설치 스크립트가 그 변수 이름을 알려 주고 서비스는 그것을 보지 못한다고 안내합니다. CLI 자체로 로그인하거나, CLI 가 자기 설정에서 읽는 자리에 키를 두세요.

### 제거

`./scripts/uninstall.sh` 는 서비스와 `.app` wrapper 만 지웁니다. `config.json`, `cache/`, `logs/`, 사용자 캐시의 CLI 작업 폴더, 그리고 이 앱이 claude-mem 설정에 썼을 수 있는 키 (`CLAUDE_MEM_EXCLUDED_PROJECTS`, `CLAUDE_MEM_FILE_READ_GATE_ENABLED`) 는 남겨 두고, 필요 없으면 직접 지울 수 있게 목록으로 알려 줍니다.

</details>

## claude-with-me 에서 옮겨 오기

ai-with-me 는 claude-with-me 가 이름을 바꾸고 모든 agent 에 열린 것입니다. 옛 폴더 옆에 clone 하고 새 설치 스크립트를 실행하세요:

```bash
git clone https://github.com/mysoul7306/ai-with-me.git
cd ai-with-me
./scripts/install.sh
```

설치 스크립트가 claude-with-me 서비스를 찾아 두 가지를 묻습니다: 그 `config.json` 을 복사할지, 서비스를 교체할지. 옛 서비스는 먼저 멈추기만 하고, 새 서버가 응답한 뒤에 옛 파일을 지웁니다. 새 서버가 뜨지 않으면 옛 서비스를 다시 올립니다. 옛 폴더 자체는 건드리지 않습니다.

달라지는 것:

- **모든 agent 가 보입니다.** claude-mem 이 이미 기록해 둔 다른 도구의 세션이 History 와 숫자에 나타납니다. Claude Code 만 보려면 `"journey": { "agents": ["claude"] }` 로 설정하세요.
- `config.json` 의 **`claude` 가 `generator` 로 바뀌었습니다** (`cliPath` 는 `command`, CLI 이름은 `"cli": "claude"`). 옛 절도 그대로 읽고, 시작 로그에 안내가 나옵니다.
- **요약이 없는 세션도 목록에 나옵니다.** 기록된 제목으로 보여 주므로 세션 수가 전보다 많아질 수 있습니다.
- **카드는 첫 접속 때 다시 씁니다** (CLI 호출 약 9 번). 옛 cache 는 가져오지 않습니다.
- 서비스, 앱, 캐시 폴더가 새 이름을 씁니다 (`com.rok-root.ai-with-me`, `AI With Me.app`, `~/Library/Caches/ai-with-me`). 맺음말은 `/api/voice` 로 제공됩니다 (전에는 `/api/claude-voice`).

claude-with-me 자신의 CLI 호출이 claude-mem 에 남긴 옛 세션은 여전히 알아보고 숨깁니다.

## 작동 방식

```
claude-mem DB ──> Express API ──> 내 AI 의 CLI ──> Journey View
  (read-only)     (server.js)      (화자)         (index.html)
```

1. **claude-mem** 이 연결된 도구의 세션을 도구 이름과 함께 SQLite DB 에 기록
2. **서버** 가 DB 를 읽기 전용으로 열어 agent 별 통계와 History 제공
3. **화자의 CLI** 가 최근 세션 제목과 요약을 바탕으로 프로필, 관계, 철학, 주간 요약, 오늘의 mood 를 씁니다 (캐시 적용). 여러 agent 가 일한 경우 전달되는 줄마다 agent 이름이 붙습니다
4. **Journey View** 가 모든 정보를 한 페이지에 보여 줍니다

claude-mem 이 무언가를 말해 준 세션만 보입니다: 요약이 있거나 관찰 기록이 하나 이상 있는 세션입니다. 프롬프트만 있는 세션은 빠집니다. 카드 옆 배지는 실제로 답한 model 을, CLI 가 알려 주지 않으면 CLI 의 이름을 보여 줍니다.

이 앱의 옛 버전 (그리고 claude-with-me) 이 한 호출 가운데 claude-mem 이 기록한 것은 프롬프트 템플릿으로 알아보고 통계, History, 주간 요약에서 뺍니다. 몇 건을 숨겼는지는 시작 로그에 나옵니다.

History 의 각 항목은 프로젝트, 그 세션에서 claude-mem 이 관찰한 작업 유형 (claude-mem 기본 유형이 먼저, 그 안에서 많은 순), agent, 그리고 claude-mem 이 기록한 경우 세션의 마지막 응답 model 을 보여 줍니다. 유형은 한 줄로 유지됩니다. 자리가 모자란 유형은 `+N` 배지 뒤에 숨고, 배지를 누르면 전부 펼쳐집니다.

### 갱신 주기

카드는 페이지를 열 때 확인하고, 타이머로 지우는 일은 없습니다.

| 카드 | 갱신 |
|---|---|
| 화자의 한마디, 화자의 Today 한 줄 (mood) | 매일, 현지 시각 05:00 이후 첫 접속 때 |
| 프로필, 관계, 철학, 아바타 장식, 강조 색 (미설정 시) | 매주, `journey.weekStartDay` 요일 05:00 이후 첫 접속 때 |
| 주간 요약 | 새 주가 시작될 때 (지난주를 요약) |
| 프로젝트 이모지 | 새 프로젝트마다 1회 |

`language`, `userName`, `role`, `journey.excludedProjectNames`, `journey.agents`, `generator.cli` 를 바꾸고 서비스를 재시작해도 카드가 다시 생성됩니다. `language` 를 바꾼 경우에는 새 카드가 준비될 때까지 이전 카드가 갱신 중 또는 stale 표시와 함께 보이고, 나머지를 바꾼 경우 이전 카드는 더 이상 보여 주지 않습니다. claude-mem 이 이야기할 첫 세션 (화면에 보이는 세션 가운데 요약이나 observation 이 하나라도 있는 것) 을 기록하기 전에는 프로필, 관계, 철학, 한마디 카드를 지어내지 않고 비워 둡니다. 프로필, 관계, 한마디 카드는 History 에 세션이 나타날 때까지도 기다립니다 (세션의 첫 5 분은 건너뜁니다). 새 카드를 만드는 동안에는 이전 카드가 화면에 남습니다. 생성이 실패하면 이전 카드를 stale 배지와 함께 보여 주고 5 분 뒤, 그다음 10, 20, 40 분, 길어도 60 분마다 다시 시도합니다. 열려 있는 페이지는 그 시각에 스스로 다시 묻습니다. 같은 카드에 대한 동시 요청은 CLI 호출 하나를 나눠 씁니다.

Launcher 는 시작할 때마다 Bun 을 찾습니다 (기록된 경로, mise, `PATH` 순). 그래서 mise 나 `bun upgrade` 로 Bun 을 올려도 재설치가 필요 없습니다.

## 예상 비용

ai-with-me 는 내 CLI 를 비대화형 모드로 불러 카드를 만듭니다.

### Model 우선순위

Claude Code 에서는 Sonnet 을 먼저 시도하고, Opus 는 **명시적 운영 실패** (rate limit, timeout, provider unavailable) 때만 대신 씁니다. 이 기본값이면 별도 설정 없이도 Claude Pro 의 세션, 주간 한도 안에 넉넉히 들어옵니다.

```json
"generator": {
  "cli": "claude",
  "modelPriority": ["sonnet", "opus"]
}
```

Max (또는 API) 를 쓰고 처음부터 높은 품질을 원하면 순서를 바꾸세요: `["opus", "sonnet"]`. model 하나만 쓰려면 항목을 하나만 적습니다. 프로젝트 이모지는 작은 분류 작업이라, 목록에 Sonnet 이 있으면 Sonnet 을 먼저 시도합니다.

다른 CLI 는 model 이름을 적지 않으면 자기 기본 model 을 고릅니다 (`codex`, `gemini`: `-m` 이 받는 이름, `antigravity`: `agy models` 가 보여 주는 이름).

### 한 달 호출 수

| 항목 | 주기 | 한 달 호출 |
|---|---|---|
| 화자의 한마디 + Today 한 줄 | 매일, 2 번 | ~60 |
| 프로필, 관계, 철학, 아바타 장식 (+ 미설정 시 강조 색) | 매주, 4-5 번 | ~20 |
| 주간 요약 | 매주, 1 번 | ~4 |
| 프로젝트 이모지 | 새 프로젝트만 | 드묾 |
| **합계** | | **~85** |

실패한 호출은 위에 적은 간격으로 다시 시도합니다. Gemini CLI 는 model 을 지정하지 않으면 호출마다 자체의 작은 routing 요청을 더합니다.

### 호출당 토큰

호출당 입력 토큰은 대부분 CLI 자체의 context (system prompt 와 내 지시 파일, rules) 라서, 내 설정의 크기에 따라 달라집니다. 출력은 작습니다 (수백 토큰).

실측 예 둘: Claude Code CLI 2.1.355 와 Sonnet, rules 가 유난히 큰 설정에서 호출당 입력 약 74K 토큰 (대부분 prompt cache 에서 읽음), 출력 0.3-0.7K. Antigravity 1.6.1 은 입력 약 13K, 출력 0.2-0.7K. 대부분의 Claude Code 설정은 입력이 훨씬 적습니다.

내 수치는 서버 로그에서 볼 수 있습니다 (서비스로 돌릴 때는 `logs/stdout.log`):

```
[cards] voice: generated by <model> (tokens in Xk, out Yk)
```

### 실제 비용

- **구독 (Claude Pro/Max 등):** 플랜에 포함되며 **별도 과금이 없습니다**. 호출은 그 CLI 의 다른 사용과 똑같이 플랜 사용량 한도에 포함됩니다.
- **API 직접 사용:** 한 달 약 85 번의 호출을, 로그에 나오는 토큰 수와 쓰는 model 의 현재 공시 가격으로 계산하면 됩니다. Claude Code 에서는 `CLAUDE.md` 가 작을수록 비례해서 줄고, `"includeUserContext": false` 면 CLI system prompt 와 카드 프롬프트만 남습니다.

<details>
<summary><strong>문제 해결</strong></summary>

| 문제 | 해결 |
|------|------|
| 카드에 오류가 나오거나 로그에 `command not found` | `generator.cli` 와 `generator.command` 를 확인하세요. 서비스의 `PATH` 는 설치할 때 기록되므로, CLI 나 그 Node 를 옮겼다면 `./scripts/install.sh` 를 다시 실행하세요 |
| 터미널에서는 CLI 가 되는데 카드만 인증 오류 | 서비스는 shell 의 환경을 보지 못합니다. shell 프로파일에서 export 한 API 키는 서비스에 없습니다. CLI 자체로 로그인하거나 CLI 의 설정에 키를 두세요. [서비스가 볼 수 있는 것] 참고 |
| 모든 카드가 "unknown model" 류로 실패 | `generator.modelPriority` 에 지금 쓰는 CLI 에 없는 model 이름이 있습니다. 키를 지워 CLI 에 맡기세요 |
| 쓰는 agent 가 chip 에 없음 | claude-mem 에 그 도구의 세션이 없습니다. claude-mem 을 그 도구에 연결하고 ([어떤 agent 가 보이나요](#어떤-agent-가-보이나요)) 한 번 써 보세요. `journey.agents` 에 세션이 없는 agent 이름이 있으면 시작 로그도 알려 줍니다 |
| 세션에 `no summary` 표시 | claude-mem 이 그 세션에서 있었던 일은 기록했지만 요약은 쓰지 않았습니다. 기록된 제목으로 보여 줍니다 |
| "claude-mem database not found" | claude-mem 플러그인이 설치돼 있고 한 번 이상 썼는지 확인하세요. 앱은 1 분마다 다시 시도합니다. `CLAUDE_MEM_DATA_DIR` 환경변수로 claude-mem 데이터를 옮겼다면, 그 변수가 설정된 shell 에서 `./scripts/install.sh` 를 실행해 서비스도 그 값을 받게 하거나 (이후 재실행은 서비스가 가진 값을 유지합니다) `claudeMem.dataDir` 을 설정하세요 |
| "The claude-mem database lacks columns this dashboard needs" | 설치된 claude-mem 이 12 보다 오래됐거나 schema 가 바뀌었습니다. 플러그인을 업데이트하세요. 빠진 column 이름은 서버 로그에 나옵니다 |
| "The claude-mem database could not be opened" | 이유는 서버 로그 (`[db]` 줄) 에 있습니다. 앱은 1 분마다 다시 시도합니다 |
| 프로필, 관계, 철학, 한마디 카드에 "Nothing here yet" | 이야기할 세션이 아직 없습니다. claude-mem 에 요약이나 observation 이 있는 세션이 없거나, `journey.agents` 와 `journey.excludedProjectNames` 가 전부 숨긴 경우입니다. 그런 세션이 하나 생기면 카드가 만들어집니다 |
| `config.json` 을 고쳤는데 안 바뀜 | 이 파일은 시작할 때 읽습니다. 서비스를 재시작하세요 (자동 시작 관리 참고) |
| 카드에 stale 배지 | 마지막 생성이 실패했습니다. 이전 결과를 보여 주며 자동으로 다시 시도합니다. 이유는 서버 로그 (`[generator]`, `[cards]` 줄) 에 있습니다 |
| 설치 스크립트가 "port ... is in use" 로 멈춤 | 다른 process 가 그 포트를 쓰고 있습니다 (누구인지 알려 줍니다). 포트를 비우거나 `config.json` 의 `port` 를 바꾸고 다시 실행하세요. 등록된 것은 없습니다 |
| WSL2 에서 systemd 를 쓸 수 없음 | `/etc/wsl.conf` 에 `[boot] systemd=true` 추가 |
| Windows 브라우저에서 Journey 가 안 열림 (WSL2) | 서버는 기본으로 `127.0.0.1` 에서 듣고, WSL2 는 보통 이를 Windows 의 `localhost` 로 넘겨 줍니다. 안 되면 `"host": "0.0.0.0"` 으로 설정하고 `http://<hostname -I 의 IP>:<포트>` 로 여세요. Journey 가 인증 없이 네트워크에 노출됩니다 |
| `421` "only answers to localhost" | `host` 가 loopback 인 동안 서버는 Host 헤더가 `localhost` / `127.0.0.1` / `::1` 일 때만 받습니다. `localhost` 로 열거나 `host` 를 바꾸세요. 같은 컴퓨터의 reverse proxy 뒤라면 proxy 가 넘겨 주는 이름을 `allowedHosts` 에 넣으세요. 대시보드 자체에는 인증이 없으니 proxy 에 두세요 |
| `421` "does not answer to this host name" | `host` 가 loopback 이 아니고 서버가 모르는 이름으로 페이지를 열었습니다. IP 주소나 컴퓨터의 hostname 을 쓰거나, 그 이름을 `allowedHosts` 에 넣고 재시작하세요. 서버가 응답하는 이름은 시작 로그에 나옵니다 |
| `403` "only accepts local connections" | `host` 가 loopback 인데 요청이 다른 기기에서, 또는 이 컴퓨터의 LAN 주소를 거쳐 왔습니다 (macOS 에서 `port` 가 1024 미만이면 서버가 모든 인터페이스에서 들어야 해서 생깁니다). `localhost` 로 열거나, 다른 기기를 허용하려면 `"host": "0.0.0.0"` 으로 설정하세요. 인증은 없습니다 |
| Claude Code 에서 "File unchanged since last read" | claude-mem 의 file read gate 입니다. `claudeMem.disableReadCache` 를 `true` 로 두고 서비스를 재시작하면 앱이 `CLAUDE_MEM_FILE_READ_GATE_ENABLED="false"` 로 설정합니다. 나중에 gate 를 다시 켜려면 claude-mem 의 `settings.json` 에서 그 키를 직접 `"true"` 로 바꾸세요 |
| 시작 로그에 `unknown key ... is ignored` | 키 이름이 틀렸거나 다른 버전의 키입니다. `config.json` 에서 지우세요 |

</details>

<details>
<summary><strong>개발</strong></summary>

```bash
bun install
bun run dev      # 내 config.json 으로 --watch 서버
bun run demo     # 지어낸 데이터와 가짜 CLI 로 화면 띄우기, 포트 3940
bun test         # 테스트: 네트워크, 계정, 진짜 CLI 없이 돕니다
```

테스트는 서버, DB 계층, CLI adapter 넷을 작은 가짜 claude-mem DB 와 `test/support/fake-cli.js` (각 CLI 의 출력 형식으로 답하는 가짜) 에 붙여 돌립니다. 카드를 쓸 수 있는 CLI 를 더하는 일은 `src/generator/adapters/` 의 파일 하나입니다. 구조는 `AGENTS.md` 에 있습니다.

</details>

## 감사의 말

[@thedotmack](https://github.com/thedotmack) 의 [claude-mem](https://github.com/thedotmack/claude-mem) 위에 만들었습니다. AI 코딩 도구의 세션을 SQLite DB 에 계속 기록해 주는 도구입니다. claude-mem 이 없었다면 보여 줄 기억도 없었을 것입니다.

[Noto Sans KR](https://fonts.google.com/noto/specimen/Noto+Sans+KR) 과 [JetBrains Mono](https://www.jetbrains.com/lp/mono/) 글꼴을 SIL Open Font License 1.1 로 함께 담았습니다 ([`public/fonts/OFL.txt`](public/fonts/OFL.txt), [`NOTICE`](NOTICE) 참고).

## License

[MIT](LICENSE)
