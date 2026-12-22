import { config } from "./config.js";

// claude-mem records which tool a session came from in
// sdk_sessions.platform_source. A known source gets a display name and a
// color; any other name is shown as it is written, so a tool that claude-mem
// learns to record later appears here without a release.
//
// Colors are picked to stay readable on the page's dark card background.
const KNOWN_AGENTS = {
  claude: { label: "Claude Code", color: "#E0876A" },
  codex: { label: "Codex", color: "#3DD6A0" },
  gemini: { label: "Gemini CLI", color: "#7BA7FF" },
  antigravity: { label: "Antigravity", color: "#B79CFF" },
  cursor: { label: "Cursor", color: "#C7CFDA" },
  opencode: { label: "OpenCode", color: "#F2B45C" },
  windsurf: { label: "Windsurf", color: "#5FD4C8" },
  kiro: { label: "Kiro", color: "#C6A8FF" },
  devin: { label: "Devin", color: "#6FC7E8" },
  kimi: { label: "Kimi", color: "#A8D672" },
  pi: { label: "Pi", color: "#E79AC3" },
  "grok-build": { label: "Grok Build", color: "#D8DEE9" },
};

// claude-mem merges most spellings itself (anything containing "codex" is
// stored as codex, every Antigravity name as antigravity-cli). The first two
// are the ones it leaves apart: a live Gemini CLI hook writes "gemini", its
// history import writes "gemini-cli". The rest are names a person would write
// in config.json for an agent claude-mem stores under a shorter one. Exact
// names only, and the SQL below is built from the same table, so a row and a
// configured name always land on the same id.
const ALIASES = {
  "gemini-cli": "gemini",
  "antigravity-cli": "antigravity",
  "claude-code": "claude",
  "claude code": "claude",
  "codex-cli": "codex",
  "codex cli": "codex",
  "gemini cli": "gemini",
  "agy": "antigravity",
  "antigravity-ide": "antigravity",
};

const FALLBACK_COLORS = ["#8FB8DE", "#D9A66B", "#9FD4A3", "#D99AD1", "#E3D36B", "#7FD1D1"];
const MAX_NAME_CHARS = 40;

// SQL expression for the normalized agent id of the row aliased `sdk`.
// An empty source is Claude Code, as claude-mem itself reads it.
const RAW_SQL = "lower(coalesce(nullif(trim(sdk.platform_source), ''), 'claude'))";
export const AGENT_SQL = `CASE ${RAW_SQL} ${Object.entries(ALIASES).map(([from, to]) => `WHEN '${from}' THEN '${to}'`).join(" ")} ELSE ${RAW_SQL} END`;

// The same normalization in JS, for names that come from config.json or a query string.
export function agentId(source) {
  const raw = String(source ?? "").trim().toLowerCase();
  return Object.hasOwn(ALIASES, raw) ? ALIASES[raw] : raw;
}

function titleCase(id) {
  return id.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

function fallbackColor(id) {
  const sum = Array.from(id).reduce((acc, ch) => (acc * 31 + ch.codePointAt(0)) % 9973, 7);
  return FALLBACK_COLORS[sum % FALLBACK_COLORS.length];
}

const customLabels = Object.fromEntries(Object.entries(config.journey.agentLabels).map(([name, label]) => [agentId(name), label]));

// { id, label, color } for one agent id (already normalized or raw).
export function agentInfo(source) {
  const id = agentId(source) || "claude";
  const known = Object.hasOwn(KNOWN_AGENTS, id) ? KNOWN_AGENTS[id] : null;
  const label = customLabels[id] ?? known?.label ?? titleCase(id.slice(0, MAX_NAME_CHARS));
  return { id, label, color: known?.color ?? fallbackColor(id) };
}

// config.journey.agents as normalized ids, without repeats. Empty = every agent.
export const shownAgentIds = [...new Set(config.journey.agents.map(agentId).filter(Boolean))];
