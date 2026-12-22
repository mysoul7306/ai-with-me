if (typeof Bun === "undefined") {
  console.error("ai-with-me needs the Bun runtime (it uses bun:sqlite). Run with: bun run server.js");
  process.exit(1);
}

import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { hostname as machineHostname } from "node:os";
import { isIPv4, isIPv6 } from "node:net";
import { execFileSync } from "node:child_process";
import { config, hostNameOf } from "./src/config.js";
import { t } from "./src/i18n.js";
import { getStats, getJourneyHistory, dbStatus, recordedAgentIds, selfRefSessionCount } from "./src/db.js";
import { agentId, shownAgentIds } from "./src/agents.js";
import {
  getProfile, getRelationship, getPhilosophy, getVoice,
  getAvatarDecor, getAccentColor, getWeeklySummary, getMood,
  getProjectEmojis, dbUnavailableResponse, TASK_LOG_ENTRIES,
} from "./src/cards.js";
import { syncClaudeMemSettings } from "./src/claude-mem-settings.js";
import { registerLogPrunerJobs, registerProjectLogRotation } from "./src/log-pruner.js";
import { CLI_CWD, checkCliVersion, generator, stopRunningCalls } from "./src/generator/index.js";
import { REFRESH_HOUR } from "./src/cache.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = config.port;
const HOST = config.host;
const JOURNEY_POLL_MS = 30 * 1000;
const PRIVILEGED_PORT_LIMIT = 1024;

const app = express();
app.disable("x-powered-by");

// Loopback protection: two checks, both active while config.host is a loopback name.
//
// 1) Peer address. On macOS a port below 1024 cannot be bound to one specific
//    address without root (listen fails with EACCES, measured with Bun 1.5.0),
//    while the wildcard address is allowed. For those ports, on macOS only, the
//    server listens on the wildcard address and rejects every non-loopback
//    peer here instead.
// 2) Host header. Requests whose Host is not a loopback name are rejected.
//    That closes the DNS-rebinding hole where a web page on a domain that
//    resolves to 127.0.0.1 could read the API as if same-origin.
const LOOPBACK_PEERS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const LOOPBACK_BIND = new Set(["127.0.0.1", "localhost", "::1", "::ffff:127.0.0.1"]);
const loopbackOnly = LOOPBACK_BIND.has(HOST);
// undefined means "listen on the wildcard address".
const bindHost = loopbackOnly && PORT < PRIVILEGED_PORT_LIMIT && process.platform === "darwin" ? undefined : HOST;
// Names from allowedHosts are answered in both modes. On loopback that is the
// reverse proxy on this machine: it connects from 127.0.0.1 and forwards the
// public name. A rebinding page arrives under its own domain, never a listed one.
const answeredNames = loopbackOnly ? new Set([...LOOPBACK_HOSTS, ...config.allowedHosts]) : namesForThisServer();
if (loopbackOnly) {
  app.use((req, res, next) => {
    if (!LOOPBACK_PEERS.has(req.socket.remoteAddress)) {
      return res.status(403).json({ error: true, reason: "peer", message: "This dashboard only accepts local connections." });
    }
    if (answeredNames.has(hostNameOf(req.headers.host))) return next();
    res.status(421).json({ error: true, reason: "host", message: 'This dashboard only answers to localhost. To answer to another name as well (a reverse proxy on this machine), add it to "allowedHosts" in config.json and restart the server.' });
  });
} else {
  // Opened to the network on purpose, but the DNS-rebinding hole is the same:
  // the attacking page always arrives under its own domain name. Addresses and
  // this machine's names are fine; any other name has to be configured.
  app.use((req, res, next) => {
    const name = hostNameOf(req.headers.host);
    if (isAddress(name) || answeredNames.has(name)) return next();
    res.status(421).json({ error: true, reason: "host", message: 'This dashboard does not answer to this host name. To allow it, add the name to "allowedHosts" in config.json and restart the server.' });
  });
}

function isAddress(name) {
  return isIPv4(name) || (name.startsWith("[") && name.endsWith("]") && isIPv6(name.slice(1, -1)));
}

function namesForThisServer() {
  const machine = hostNameOf(machineHostname());
  const short = machine.split(".")[0];
  const machineNames = machine ? [machine, short, `${short}.local`] : [];
  return new Set([...LOOPBACK_HOSTS, hostNameOf(HOST), ...machineNames, ...bonjourNames(), ...config.allowedHosts]);
}

// macOS keeps the Bonjour name (<LocalHostName>.local) apart from the hostname,
// which DHCP or reverse DNS may have set to something else.
function bonjourNames() {
  if (process.platform !== "darwin") return [];
  try {
    const name = execFileSync("/usr/sbin/scutil", ["--get", "LocalHostName"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim().toLowerCase();
    return name ? [name, `${name}.local`] : [];
  } catch {
    return [];
  }
}

app.use(express.static(join(__dirname, "public")));

const wantWait = (req) => req.query.wait === "1";

app.get("/api/config", (_req, res) => {
  res.json({
    userName: config.userName,
    role: config.role,
    avatar: config.avatar,
    // null means "ask /api/accent-color" (the generator suggests one).
    accentColor: config.accentColor,
    language: config.language,
    // The AI that writes the cards; the ui strings already carry its name.
    narrator: { id: generator.id, name: generator.name, agentId: generator.agentId },
    ui: t.ui,
    pollIntervalMs: JOURNEY_POLL_MS,
    refreshHour: REFRESH_HOUR,
  });
});

app.get("/api/stats", (_req, res) => {
  const db = dbStatus();
  res.json({ ...getStats(), db: { available: db.available, message: db.message, kind: db.kind } });
});

// The emoji map remembers every project ever seen, including ones hidden since;
// only those this response shows (history, last week, or a project heading in
// the summary text) are sent.
function shownEmojis(emojis, projects, summaryText) {
  const shown = new Set(projects);
  return Object.fromEntries(
    Object.entries(emojis).filter(([name]) => shown.has(name) || (summaryText ?? "").includes(`**${name}**`))
  );
}

app.get("/api/journey", async (req, res) => {
  // Without this an unavailable DB would read as "no sessions last week" and
  // the page would replace its last good timeline with an empty one.
  const db = dbStatus();
  if (!db.available) return res.json({ error: true, reason: "db", kind: db.kind, message: db.message });

  // ?agent=<id> narrows History to one agent (an id from `agents` below).
  // The weekly summary always covers every shown agent.
  const agent = typeof req.query.agent === "string" && req.query.agent.trim() ? agentId(req.query.agent) : null;
  const history = getJourneyHistory(undefined, { agent });
  // History is answered from the DB; the weekly summary and project emojis
  // are generated in the background and picked up by the next poll.
  const weeklySummary = await getWeeklySummary({ wait: wantWait(req) });
  const projects = [...new Set([...history.map((h) => h.project), ...(weeklySummary.projects ?? [])])];
  const emojis = await getProjectEmojis(projects, { wait: wantWait(req) });

  const historyWithEmoji = history.map((h) => ({ ...h, projectEmoji: emojis[h.project] || "" }));
  const { projects: _omit, ...weekly } = weeklySummary;
  res.json({
    history: historyWithEmoji,
    weeklySummary: weekly,
    projectEmojis: shownEmojis(emojis, projects, weekly.text),
    // Every agent with a session to show, busiest first, and the filter in effect.
    agents: getStats().agents,
    agent,
  });
});

// Cards grounded in the DB are not generated while the DB is unavailable
// (they would describe zero sessions); the previous entry is served as stale.
function withDb(type, produce) {
  return async (req, res) => {
    const db = dbStatus();
    if (!db.available) return res.json(dbUnavailableResponse(type, db));
    res.json(await produce({ wait: wantWait(req) }));
  };
}

// Passed as functions: a cached card is answered without touching the DB.
const taskHistory = () => getJourneyHistory(TASK_LOG_ENTRIES);

app.get("/api/mood", withDb("mood", (o) => getMood(getStats, taskHistory, o)));
app.get("/api/profile", withDb("profile", (o) => getProfile(getStats, taskHistory, o)));
app.get("/api/relationship", withDb("relationship", (o) => getRelationship(getStats, taskHistory, o)));
app.get("/api/philosophy", withDb("philosophy", (o) => getPhilosophy(getStats, o)));
app.get("/api/voice", withDb("voice", (o) => getVoice(getStats, taskHistory, o)));
app.get("/api/avatar-decor", async (req, res) => res.json(await getAvatarDecor({ wait: wantWait(req) })));
app.get("/api/accent-color", async (req, res) => res.json(await getAccentColor({ wait: wantWait(req) })));

app.use((req, res) => {
  res.status(404).json({ error: true, reason: "not_found", message: `No route for ${req.method} ${req.path}` });
});

// Any thrown error becomes JSON (the page parses every response as JSON) and
// one server log line with the route, instead of Express's HTML page.
app.use((err, req, res, _next) => {
  console.error(`[server] ${req.method} ${req.path} failed: ${err?.stack ?? err}`);
  res.status(500).json({ error: true, reason: "server", message: err?.message ?? "internal error" });
});

// Express also calls the listen callback with the error when listen fails;
// the "error" handler below reports it and exits, so nothing starts here.
const onListen = (err) => {
  if (err) return;
  const allInterfaces = HOST === "0.0.0.0" || HOST === "::";
  const urlHost = allInterfaces ? "localhost" : HOST.includes(":") ? `[${HOST}]` : HOST;
  const bindNote = allInterfaces ? " (all interfaces, no authentication)" : bindHost ? "" : " (wildcard bind, local connections only)";
  console.log(`\n  ai-with-me is running at http://${urlHost}:${PORT}${bindNote}`);
  if (!loopbackOnly || config.allowedHosts.length > 0) {
    console.log(`  Host names answered: ${[...answeredNames].join(", ")}${loopbackOnly ? "" : ", any IP address"}`);
  }
  console.log(`  Refresh: voice + mood daily at ${REFRESH_HOUR}:00, weekly cards on day ${config.journey.weekStartDay} at ${REFRESH_HOUR}:00 (checked on load, no deletion)`);
  const models = config.generator.modelPriority.length > 0 ? config.generator.modelPriority.join(" > ") : "CLI default";
  console.log(`  Generator: ${generator.cliName} (${config.generator.command}, models ${models}, cwd ${CLI_CWD}, user context ${config.generator.includeUserContext ? "on" : "off"})`);
  console.log(`  Generator adapter: ${generator.verification}`);
  console.log(`  Agents shown: ${shownAgentIds.length > 0 ? shownAgentIds.join(", ") : "every tool claude-mem recorded"}`);

  const db = dbStatus();
  console.log(`  [db] ${db.available ? `ready, ${selfRefSessionCount()} past self-referential session(s) hidden` : `unavailable: ${db.message}`}`);
  const recorded = db.available ? recordedAgentIds() : null;
  const unrecorded = recorded ? shownAgentIds.filter((id) => !recorded.includes(id)) : [];
  if (unrecorded.length > 0) {
    console.warn(`  [db] journey.agents: no session is recorded under ${unrecorded.map((id) => JSON.stringify(id)).join(", ")} (on record: ${recorded.join(", ") || "none"})`);
  }
  checkCliVersion();

  registerLogPrunerJobs();
  registerProjectLogRotation();

  const sync = syncClaudeMemSettings(config.claudeMem);
  for (const m of sync.messages) console.log(`  [claude-mem] ${m}`);
};

// Each CLI call runs in a process group of its own (so a timeout can end all
// of it), which means it does not end with this process unless told to.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    stopRunningCalls();
    process.exit(0);
  });
}

const server = bindHost ? app.listen(PORT, bindHost, onListen) : app.listen(PORT, onListen);
server.on("error", (err) => {
  console.error(`[server] cannot listen on ${bindHost ?? "*"}:${PORT}: ${err.message}`);
  process.exit(1);
});
