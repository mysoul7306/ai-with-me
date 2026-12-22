// The page script of public/index.html run against a small fake DOM.
// Every session, agent and number here is made up; nothing reads config.json
// or a claude-mem database, and no network request is made.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const HTML = readFileSync(join(ROOT, "public", "index.html"), "utf8");
const SCRIPT = HTML.match(/<script>([\s\S]*)<\/script>/)[1];
const readUi = (language) => JSON.parse(readFileSync(join(ROOT, "i18n", `${language}.json`), "utf8")).ui;
const UI = readUi("en");
const EXPORTS = ["countFittingTypes", "shortModelName", "orderTypes", "historyItemHtml", "loadJourney"];

/* ===== fake DOM ===== */

const unescapeHtml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const datasetKey = (attribute) => attribute.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase());

class El {
  constructor(world, tag = "div") {
    Object.assign(this, { world, tag, attrs: {}, kids: [], parent: null, dataset: {}, listeners: {}, htmlWrites: 0, isHidden: false });
    this.style = { setProperty() {} };
    this.classes = new Set();
    this.classList = {
      add: (name) => { world.log.push("w"); this.classes.add(name); },
      remove: (...names) => { world.log.push("w"); names.forEach((name) => this.classes.delete(name)); },
      contains: (name) => this.classes.has(name),
      toggle() {},
    };
  }
  get hidden() { return this.isHidden; }
  set hidden(value) { this.world.log.push("w"); this.isHidden = value; }
  get textContent() { return this.kids.map((kid) => (typeof kid === "string" ? kid : kid.textContent)).join(""); }
  set textContent(value) { this.world.log.push("w"); this.kids = [String(value)]; }
  get innerHTML() { return this.html ?? ""; }
  set innerHTML(html) {
    this.htmlWrites += 1;
    this.html = html;
    this.kids.filter((kid) => typeof kid !== "string").forEach((kid) => { kid.parent = null; });
    this.kids = [];
    parseInto(this, html);
    // A real browser drops focus when the focused element is replaced.
    if (this.world.active && !this.world.contains(this.world.active)) this.world.active = null;
  }
  setAttribute(name, value) { this.world.log.push("w"); this.attrs[name] = value; }
  append(...kids) { this.kids.push(...kids); }
  appendChild(kid) { this.kids.push(kid); }
  replaceChildren(...kids) { this.kids = kids; }
  remove() {}
  addEventListener(name, listener) { this.listeners[name] = listener; }
  focus() { this.world.active = this; }
  descendants() { return this.kids.filter((kid) => typeof kid !== "string").flatMap((kid) => [kid, ...kid.descendants()]); }
  matches(selector) {
    const [, name, typed] = /^\.([\w-]+)(\[data-type\])?$/.exec(selector) ?? [];
    return this.classes.has(name) && (!typed || "type" in this.dataset);
  }
  querySelectorAll(selector) { return this.descendants().filter((el) => el.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    let el = this;
    while (el && !el.matches(selector)) el = el.parent;
    return el;
  }
  // Widths follow the text length, so what fits on a line can be calculated.
  getBoundingClientRect() {
    this.world.log.push("r");
    const text = this.textContent.length * this.world.charWidth + 16;
    if (this.classes.has("tl-project")) return { width: Math.min(text, this.world.width) };
    if (this.classes.has("tl-type")) return { width: this.isHidden ? 0 : text };
    return { width: this.world.width };
  }
}

function parseInto(top, html) {
  let current = top;
  for (const [, close, tag, attributes, text] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    if (text !== undefined) { current.kids.push(unescapeHtml(text)); continue; }
    if (tag === "br") continue;
    if (close) { current = current.parent; continue; }
    const el = new El(top.world, tag);
    el.parent = current;
    current.kids.push(el);
    current = el;
    for (const [, name, raw] of attributes.matchAll(/([\w-]+)="([^"]*)"/g)) {
      const value = unescapeHtml(raw);
      el.attrs[name] = value;
      if (name === "class") value.split(" ").forEach((c) => el.classes.add(c));
      if (name.startsWith("data-")) el.dataset[datasetKey(name)] = value;
    }
  }
}

function createWorld() {
  const byId = new Map();
  const world = { width: 400, charWidth: 6, log: [], frames: [], active: null, onTimelineResize: null, onFontLoad: null };
  world.get = (id) => {
    if (!byId.has(id)) byId.set(id, new El(world));
    return byId.get(id);
  };
  world.contains = (el) => {
    let top = el;
    while (top.parent) top = top.parent;
    return [...byId.values()].includes(top);
  };
  return world;
}

const settle = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };

// Boots the page. `answer(path)` gives the /api/journey response and
// `answerStats()` the /api/stats one: an object, or a promise of one for a
// request that is still on its way.
async function openPage(answer, config = {}, answerStats = () => ({ content: null, pending: true })) {
  const world = createWorld();
  const requests = [];
  const journeyRequests = () => requests.filter((path) => path.startsWith("/api/journey"));
  const timers = [];
  const bodyFor = (path) => {
    if (path === "/api/config") return { userName: "Alex", language: "en", ui: UI, accentColor: "#112233", ...config };
    if (path.startsWith("/api/journey")) return answer(path);
    if (path === "/api/stats") return answerStats();
    return { content: null, pending: true };
  };
  const fetch = async (path) => {
    requests.push(path);
    const body = await bodyFor(path);
    return { ok: true, status: 200, json: async () => body };
  };
  const document = {
    visibilityState: "visible",
    documentElement: new El(world),
    getElementById: world.get,
    createElement: (tag) => new El(world, tag),
    querySelectorAll: () => [],
    addEventListener() {},
    get activeElement() { return world.active; },
    fonts: { addEventListener: (_, listener) => { world.onFontLoad = listener; } },
  };
  class ResizeObserver {
    constructor(listener) { this.listener = listener; }
    observe(el) { if (el === world.get("journey-timeline")) world.onTimelineResize = this.listener; }
  }
  const globals = {
    document,
    fetch,
    ResizeObserver,
    window: { addEventListener() {}, innerWidth: 1280 },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: (run, ms) => timers.push({ run, ms }),
    clearInterval() {},
    requestAnimationFrame: (run) => world.frames.push(run),
    cancelAnimationFrame: () => { world.frames = []; },
    location: { search: "" },
    navigator: { language: "en" },
    getComputedStyle: () => ({ columnGap: "6px" }),
    console: { ...console, warn() {}, error() {} },
  };
  const api = new Function(...Object.keys(globals), `${SCRIPT}\n;return { ${EXPORTS.join(", ")} };`)(...Object.values(globals));
  await settle();

  const timeline = world.get("journey-timeline");
  const filter = world.get("agent-filter");
  return {
    api, world, timeline, filter, journeyRequests,
    weekly: world.get("journey-weekly"),
    statsRequests: () => requests.filter((path) => path === "/api/stats").length,
    poll: async () => { timers.find(({ ms }) => ms === 30000).run(); await settle(); },
    rows: () => timeline.querySelectorAll(".tl-tags"),
    chips: () => filter.querySelectorAll(".agent-chip"),
    chip: (id) => filter.querySelectorAll(".agent-chip").find((el) => el.dataset.agent === id),
    pressedChips: () => filter.querySelectorAll(".agent-chip").filter((el) => el.attrs["aria-pressed"] === "true").map((el) => el.dataset.agent),
    // The innermost element is what a click lands on, not the button itself.
    pressChip: async (id) => {
      const chip = filter.querySelectorAll(".agent-chip").find((el) => el.dataset.agent === id);
      filter.listeners.click({ target: chip.querySelector(".agent-chip-name") });
      await settle();
    },
    pressMore: (i) => timeline.listeners.click({ target: timeline.querySelectorAll(".tl-tags")[i].querySelector(".tl-more") }),
    resize: (width) => {
      world.width = width;
      world.onTimelineResize();
      world.frames.splice(0).forEach((run) => run());
    },
  };
}

/* ===== made-up data ===== */

const TYPES = ["discovery", "bugfix", "feature", "change", "decision", "refactor", "security_note", "sensitive", "security_alert", "made-up", "other-one", "third-one"];
const CLAUDE = { id: "claude", label: "Claude Code", color: "#E0876A", sessions: 1200, observations: 34000 };
const CODEX = { id: "codex", label: "Codex", color: "#3DD6A0", sessions: 40, observations: 500 };
const agentFields = (agent) => ({ agent: agent.id, agentLabel: agent.label, agentColor: agent.color });

const item = (n, extra = {}) => ({
  id: `s${n}`, date: "2026-12-01", project: "proj", title: `T${n}`, description: "D",
  types: TYPES, model: "claude-fable-5-2", summarized: true, ...agentFields(CLAUDE), ...extra,
});

const MIXED = [item(1), item(2, { ...agentFields(CODEX), model: "gpt-x", types: ["bugfix"] }), item(3, { ...agentFields(CODEX), model: null, summarized: false })];

// Answers like the server does: ?agent= narrows history, agents stays complete.
const serve = (history, agents) => (path) => {
  const agent = new URL(path, "http://local").searchParams.get("agent");
  return { history: agent ? history.filter((h) => h.agent === agent) : history, agents, agent };
};

const openWith = async (history, agents = [CLAUDE]) => {
  let current = history;
  const page = await openPage((path) => serve(current, agents)(path));
  return { ...page, show: async (next) => { current = next; await page.api.loadJourney(); await settle(); } };
};

const badges = (row) => {
  const more = row.querySelector(".tl-more");
  return {
    shown: row.querySelectorAll(".tl-type").filter((el) => el !== more && !el.hidden).length,
    more: more && !more.hidden ? more.textContent : null,
  };
};
const usedWidth = (row) => row.querySelectorAll(".tl-type").filter((el) => !el.hidden)
  .reduce((sum, el) => sum + 6 + el.getBoundingClientRect().width, row.querySelector(".tl-project").getBoundingClientRect().width);
const rowState = (row) => ["is-fitted", "is-wrapped", "is-open"].filter((name) => row.classList.contains(name));

/* ===== tests ===== */

describe("names", () => {
  test("the page has no Claude-only names, routes or ids left", () => {
    const visible = HTML.replace(/<script>[\s\S]*<\/script>/, "").replace(/claude-mem/g, "");
    expect(visible).not.toMatch(/claude/i);
    expect(SCRIPT).not.toMatch(/claude-voice|claudeToUser|userToClaude|sectionClaude|rel-claude/);
    expect(HTML).toContain("<title>AI with Me</title>");
  });

  test("the favicon link points to a file that is there", () => {
    const [, href] = HTML.match(/<link rel="icon"[^>]* href="\/([^"]+)"/);
    const bytes = readFileSync(join(ROOT, "public", href));
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  });

  test("the relationship bubble carries the narrator's name, and AI without one", async () => {
    const named = await openPage(() => ({ history: [] }), { narrator: { id: "gemini", name: "Gemini", agentId: "gemini" } });
    expect(named.world.get("narrator-name").textContent).toBe("Gemini");
    expect(HTML).toContain('id="narrator-name">AI<');
  });

  test("every ui key the page asks for exists in both languages", () => {
    const keys = new Set([...SCRIPT.matchAll(/\bt\('(\w+)'/g), ...SCRIPT.matchAll(/applySectionTitle\('[\w-]+', '(\w+)'/g)].map((m) => m[1]));
    expect(keys.size).toBeGreaterThan(20);
    for (const language of ["en", "ko"]) {
      const ui = readUi(language);
      expect([...keys].filter((key) => typeof ui[key] !== "string")).toEqual([]);
    }
  });
});

describe("agent filter", () => {
  test("one agent: no filter row and no agent on the history items", async () => {
    const page = await openWith([item(1)], [CLAUDE]);
    expect(page.filter.innerHTML).toBe("");
    expect(page.chips()).toHaveLength(0);
    expect(page.timeline.innerHTML).not.toContain("tl-agent");
    expect(page.timeline.innerHTML).toContain("fable-5-2");
  });

  test("one agent other than the narrator's: named on the items, still no filter row", async () => {
    const codexOnly = [item(1, { ...agentFields(CODEX), model: "gpt-x" })];
    const open = (narrator) => openPage(serve(codexOnly, [CODEX]), narrator ? { narrator } : {});
    const other = await open({ id: "claude", name: "Claude", agentId: "claude" });
    expect(other.filter.innerHTML).toBe("");
    expect(other.timeline.querySelectorAll(".tl-model").map((el) => el.textContent)).toEqual(["Codex · gpt-x"]);
    const same = await open({ id: "codex", name: "Codex", agentId: "codex" });
    const unknown = await open(null);
    const nameless = await open({ id: "x", name: "X" });
    for (const page of [same, unknown, nameless]) {
      expect(page.filter.innerHTML).toBe("");
      expect(page.timeline.querySelectorAll(".tl-agent")).toHaveLength(0);
      expect(page.rows()).toHaveLength(1);
    }
  });

  test("an answer without an agents list draws the timeline as with one agent", async () => {
    const page = await openPage(() => ({ history: [item(1)] }));
    expect(page.chips()).toHaveLength(0);
    expect(page.rows()).toHaveLength(1);
  });

  test("two agents: a chip each after All, and the agent on every item", async () => {
    const page = await openWith(MIXED, [CLAUDE, CODEX]);
    expect(page.filter.hidden).toBe(false);
    expect(page.filter.attrs["aria-label"]).toBe(UI.agentsFilterLabel);
    expect(page.chips().map((el) => [el.tag, el.dataset.agent, el.textContent])).toEqual([
      ["button", "", "All 1,240"], ["button", "claude", "Claude Code 1,200"], ["button", "codex", "Codex 40"],
    ]);
    expect(page.chip("codex").attrs.title).toBe("Codex: 40 sessions, 500 observations");
    expect(page.pressedChips()).toEqual([""]);
    expect(page.timeline.querySelectorAll(".tl-model").map((el) => el.textContent)).toEqual([
      "Claude Code · fable-5-2", "Codex · gpt-x", "Codex · no summary",
    ]);
  });

  test("a pressed chip goes into the request, at once and in later polls; All takes it out", async () => {
    const page = await openWith(MIXED, [CLAUDE, CODEX]);
    await page.pressChip("codex");
    expect(page.journeyRequests()).toEqual(["/api/journey", "/api/journey?agent=codex"]);
    expect(page.pressedChips()).toEqual(["codex"]);
    expect(page.timeline.querySelectorAll(".tl-agent").map((el) => el.textContent)).toEqual(["Codex", "Codex"]);
    await page.poll();
    expect(page.journeyRequests().at(-1)).toBe("/api/journey?agent=codex");
    await page.pressChip("");
    expect(page.journeyRequests().at(-1)).toBe("/api/journey");
    expect(page.rows()).toHaveLength(3);
  });

  test("a chip shows as pressed before its answer is there", async () => {
    const answer = serve(MIXED, [CLAUDE, CODEX]);
    const page = await openPage((path) => (path.includes("agent=codex") ? new Promise(() => {}) : answer(path)));
    await page.pressChip("codex");
    expect(page.pressedChips()).toEqual(["codex"]);
    expect(page.rows()).toHaveLength(3);
  });

  test("an agent id is URL-encoded", async () => {
    const odd = { ...CODEX, id: "my tool&x=1" };
    const page = await openWith([item(1)], [CLAUDE, odd]);
    await page.pressChip(odd.id);
    expect(page.journeyRequests().at(-1)).toBe("/api/journey?agent=my%20tool%26x%3D1");
  });

  test("the answer to an overtaken request is not drawn", async () => {
    const answer = serve(MIXED, [CLAUDE, CODEX]);
    let release;
    let slow = false;
    const page = await openPage((path) => (slow && path === "/api/journey"
      ? new Promise((resolve) => { release = () => resolve(answer(path)); })
      : answer(path)));
    slow = true;
    await page.poll();
    await page.pressChip("codex");
    expect(page.rows()).toHaveLength(2);
    release();
    await settle();
    expect(page.rows()).toHaveLength(2);
    expect(page.pressedChips()).toEqual(["codex"]);
  });

  test("a chosen agent that leaves the list falls back to every agent", async () => {
    const agents = [CLAUDE, CODEX, { ...CODEX, id: "gemini", label: "Gemini CLI" }];
    let gone = false;
    const page = await openPage((path) => serve(MIXED, gone ? agents.slice(0, 2) : agents)(path));
    await page.pressChip("gemini");
    expect(page.pressedChips()).toEqual(["gemini"]);
    gone = true;
    await page.poll();
    expect(page.journeyRequests().slice(-2)).toEqual(["/api/journey?agent=gemini", "/api/journey"]);
    expect(page.pressedChips()).toEqual([""]);
    expect(page.rows()).toHaveLength(3);
  });

  test("the chips follow at once when the chosen agent is gone, even if the next request fails", async () => {
    const gemini = { ...CODEX, id: "gemini", label: "Gemini CLI" };
    for (const [left, ids] of [[[CLAUDE, CODEX], ["", "claude", "codex"]], [[CLAUDE], []]]) {
      let gone = false;
      const page = await openPage((path) => {
        if (gone && path === "/api/journey") return { error: true, reason: "server", message: "x" };
        return serve(MIXED, gone ? left : [CLAUDE, CODEX, gemini])(path);
      });
      await page.pressChip("gemini");
      page.chip("gemini").focus();
      gone = true;
      await page.poll();
      expect(page.chips().map((el) => el.dataset.agent)).toEqual(ids);
      expect(page.pressedChips()).toEqual(ids.slice(0, 1));
      expect(page.world.active).toBe(page.chip("") ?? null);
      expect(page.timeline.querySelectorAll(".error-message")).toHaveLength(1);
    }
  });

  test("a chosen agent without a session to show gets a message, not a blank", async () => {
    const page = await openWith([item(1)], [CLAUDE, CODEX]);
    await page.pressChip("codex");
    expect(page.timeline.querySelector(".history-empty").textContent).toBe("No Codex session to show here yet");
  });

  test("a failed request does not leave another agent's items under the pressed chip", async () => {
    const answer = serve(MIXED, [CLAUDE, CODEX]);
    let down = false;
    const page = await openPage((path) => (down ? { error: true, reason: "server", message: "x" } : answer(path)));
    down = true;
    await page.poll();
    expect(page.rows()).toHaveLength(3); // same filter: the last good timeline stays
    await page.pressChip("codex");
    expect(page.rows()).toHaveLength(0);
    expect(page.timeline.querySelectorAll(".error-message")).toHaveLength(1);
    down = false;
    await page.poll();
    expect(page.rows()).toHaveLength(2);
  });

  test("keyboard focus survives a redraw of the chips", async () => {
    let agents = [CLAUDE, CODEX];
    const page = await openPage((path) => serve(MIXED, agents)(path));
    page.chip("codex").focus();
    const writes = page.filter.htmlWrites;
    await page.poll();
    expect(page.filter.htmlWrites).toBe(writes); // same numbers: nothing redrawn
    agents = [CLAUDE, { ...CODEX, sessions: 41 }];
    await page.poll();
    expect(page.filter.htmlWrites).toBe(writes + 1);
    expect(page.world.active).toBe(page.chip("codex"));
    agents = [CLAUDE, { ...CODEX, id: "gemini", label: "Gemini CLI" }];
    await page.poll();
    expect(page.world.active).toBe(page.chip(""));
  });
});

describe("weekly card, filter and History", () => {
  const WEEK = { sessionCount: 3, startDate: "2026-11-23", endDate: "2026-11-29", text: "**proj**\nDone", model: "claude-fable-5-2", generatedAt: "2026-11-30T05:00:00.000Z" };
  const withWeek = (history, agents, weeklySummary = WEEK) => (path) => ({ ...serve(history, agents)(path), weeklySummary });

  test("the filter row stands between the weekly card and History", async () => {
    const at = ["journey-weekly", "agent-filter", "journey-timeline"].map((id) => HTML.indexOf(`<div id="${id}"`));
    expect(at.every((index) => index > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    const page = await openPage(withWeek(MIXED, [CLAUDE, CODEX]));
    expect(page.weekly.querySelectorAll(".weekly-card")).toHaveLength(1);
    expect(page.timeline.querySelectorAll(".weekly-card")).toHaveLength(0);
    expect(page.timeline.querySelectorAll(".history-title")).toHaveLength(1);
  });

  test("an answer without a weekly summary leaves its place empty", async () => {
    const page = await openWith(MIXED, [CLAUDE, CODEX]);
    expect(page.weekly.innerHTML).toBe("");
    expect(page.rows()).toHaveLength(3);
  });

  test("a chip redraws History only: the weekly card, the focus and the chips stay", async () => {
    const page = await openPage(withWeek(MIXED, [CLAUDE, CODEX]));
    const chip = page.chip("codex");
    const writes = [page.weekly.htmlWrites, page.filter.htmlWrites, page.timeline.htmlWrites];
    chip.focus();
    await page.pressChip("codex");
    await page.poll();
    expect([page.weekly.htmlWrites, page.filter.htmlWrites, page.timeline.htmlWrites]).toEqual([writes[0], writes[1], writes[2] + 1]);
    expect(page.world.active).toBe(chip);
    expect(page.pressedChips()).toEqual(["codex"]);
    expect([chip.tag, chip.attrs.type]).toEqual(["button", "button"]); // Enter and Space press it
  });

  test("a new weekly card does not redraw the chips or History", async () => {
    let week = { ...WEEK, text: null, pending: true };
    const page = await openPage((path) => withWeek(MIXED, [CLAUDE, CODEX], week)(path));
    const writes = [page.weekly.htmlWrites, page.filter.htmlWrites, page.timeline.htmlWrites];
    const more = page.rows()[0].querySelector(".tl-more");
    more.focus();
    week = WEEK;
    await page.poll();
    expect([page.weekly.htmlWrites, page.filter.htmlWrites, page.timeline.htmlWrites]).toEqual([writes[0] + 1, writes[1], writes[2]]);
    expect(page.weekly.querySelector(".weekly-body").textContent).toContain("proj");
    expect(page.world.active).toBe(more);
  });

  test("a failed chip request replaces History, not the weekly card or its model line", async () => {
    let down = false;
    const page = await openPage((path) => (down ? { error: true, reason: "server", message: "x" } : withWeek(MIXED, [CLAUDE, CODEX])(path)));
    down = true;
    await page.pressChip("codex");
    expect(page.timeline.querySelectorAll(".error-message")).toHaveLength(1);
    expect(page.weekly.querySelectorAll(".weekly-card")).toHaveLength(1);
    expect(page.world.get("journey-meta").textContent).toContain("claude-fable-5-2");
  });
});

describe("stats follow the journey poll", () => {
  const statsOf = (totalSessions) => ({ totalSessions, totalObservations: 9, daysTogether: 2, projects: ["proj"], firstSessionAt: "2026-12-01T00:00:00.000Z", db: { available: true } });
  const oneMore = [CLAUDE, { ...CODEX, sessions: 41 }];

  test("read again once when the session total changed, not with every poll", async () => {
    let agents = [CLAUDE, CODEX];
    const page = await openPage((path) => serve(MIXED, agents)(path), {}, () => statsOf(agents[0].sessions + agents[1].sessions));
    await page.poll();
    await page.pressChip("codex"); // a narrowed list is not a changed total
    expect(page.statsRequests()).toBe(1);
    agents = oneMore;
    await page.poll();
    expect(page.statsRequests()).toBe(2);
    expect(page.chip("").textContent).toBe("All 1,241");
    expect(page.world.get("header-meta").textContent).toContain("1,241");
    expect(page.world.get("stats-grid").textContent).toContain("1,241");
    await page.poll();
    expect(page.statsRequests()).toBe(2);
  });

  test("a total that stats never reach is asked for once", async () => {
    const page = await openPage(serve(MIXED, [CLAUDE, CODEX]), {}, () => statsOf(7));
    await page.poll();
    await page.poll();
    expect(page.statsRequests()).toBe(2);
  });

  test("a change noticed while stats are on their way is looked at by the next poll", async () => {
    let agents = [CLAUDE, CODEX];
    let release = null;
    let hold = false;
    const page = await openPage((path) => serve(MIXED, agents)(path), {}, () => {
      const stats = statsOf(agents[0].sessions + agents[1].sessions);
      return hold ? new Promise((resolve) => { release = () => resolve(stats); }) : stats;
    });
    hold = true;
    agents = oneMore;
    await page.poll();
    agents = [CLAUDE, { ...CODEX, sessions: 42 }];
    await page.poll();
    expect(page.statsRequests()).toBe(2);
    hold = false;
    release();
    await settle();
    await page.poll();
    expect(page.statsRequests()).toBe(3);
    expect(page.world.get("header-meta").textContent).toContain("1,242");
  });

  test("an answer without an agents list asks for nothing", async () => {
    const page = await openPage(() => ({ history: [item(1)] }), {}, () => statsOf(5));
    await page.poll();
    expect(page.statsRequests()).toBe(1);
  });
});

describe("history item", () => {
  test("agent names, titles, projects, types, models and ids are escaped", async () => {
    const bad = '"><img src=x onerror="a">';
    const agent = { id: bad, label: bad, color: 'red" onclick="x', sessions: 1, observations: 1 };
    const page = await openWith([item(1, { ...agentFields(agent), id: bad, title: bad, description: bad, project: bad, types: [bad], model: bad })], [CLAUDE, agent]);
    const html = page.filter.innerHTML + page.timeline.innerHTML;
    expect(html).not.toMatch(/<img|onclick/);
    expect(page.chips()[2].dataset.agent).toBe(bad);
    expect(page.timeline.querySelector(".tl-title").textContent).toBe(bad);
    expect(page.timeline.querySelector(".tl-agent").textContent).toBe(bad);
    expect(page.timeline.querySelector(".tl-agent").attrs.style).toMatch(/^--agent-color:#[0-9a-f]{6}$/i);
  });

  test("only summarized false is marked", async () => {
    const { api } = await openWith([]);
    const marked = (summarized) => api.historyItemHtml(item(1, { summarized }), true).includes("tl-unsummarized");
    expect([false, true, undefined].map(marked)).toEqual([true, false, false]);
    expect(api.historyItemHtml(item(1, { summarized: false }))).toContain(UI.unsummarizedTooltip);
  });

  test("the model line sits between badges and title and is absent when empty", async () => {
    const { api } = await openWith([]);
    const html = api.historyItemHtml(item(1, { model: "claude-haiku-4-5-20251001" }));
    expect(html).toMatch(/title="[^"]*claude-haiku-4-5-20251001"><span aria-hidden="true">✨<\/span> haiku-4-5</);
    expect(html.indexOf("tl-model")).toBeGreaterThan(html.indexOf("tl-tags"));
    expect(html.indexOf("tl-model")).toBeLessThan(html.indexOf("tl-title"));
    for (const model of [null, undefined, "", 3]) expect(api.historyItemHtml(item(1, { model }))).not.toContain("tl-model");
  });

  test("model names are shortened only in the Claude form", async () => {
    const { api } = await openWith([]);
    const names = {
      "claude-fable-5-2": "fable-5-2", "claude-haiku-4-5-20251001": "haiku-4-5", "claude-3-5-sonnet-20241022": "3-5-sonnet",
      "gpt-x": "gpt-x", "us.anthropic.claude-opus-5-6": "us.anthropic.claude-opus-5-6", "claude-": "claude-", "claude-20251001": "claude-20251001",
    };
    for (const [id, short] of Object.entries(names)) expect(api.shortModelName(id)).toBe(short);
  });
});

describe("type badges", () => {
  test("countFittingTypes", async () => {
    const { api } = await openWith([]);
    const count = (extra) => api.countFittingTypes({ rowWidth: 200, projectWidth: 50, typeWidths: [40, 40, 40], moreWidth: 20, gap: 5, ...extra });
    expect([185, 184, 165, 164, 100].map((rowWidth) => count({ rowWidth }))).toEqual([3, 2, 2, 1, 0]);
    expect(count({ typeWidths: [] })).toBe(0);
    expect(count({ rowWidth: 165, moreWidth: 26 })).toBe(1);
    expect(count({ rowWidth: 95, typeWidths: [40] })).toBe(1);
    expect([134, 133].map((rowWidth) => count({ projectWidth: 180, minProjectWidth: 64, rowWidth }))).toEqual([1, 0]);
  });

  test("known types come first, in the order received", async () => {
    const { api } = await openWith([]);
    expect(api.orderTypes(["zz", "feature", "bugfix", "aa", null, " "], { bugfix: 1, feature: 1 })).toEqual(["feature", "bugfix", "zz", "aa"]);
  });

  test("a row stays on one line at every width and the counts add up", async () => {
    const page = await openWith([item(1), item(2, { types: ["bugfix"] }), item(3, { types: [] })]);
    expect(page.rows().slice(1).map(badges)).toEqual([{ shown: 1, more: null }, { shown: 0, more: null }]);
    const wrong = [];
    for (let width = 200; width <= 1600; width += 7) {
      page.resize(width);
      const [row] = page.rows();
      const { shown, more } = badges(row);
      if (usedWidth(row) > width || shown + Number(more?.slice(1) ?? 0) !== TYPES.length) wrong.push(width);
    }
    expect(wrong).toEqual([]);
    page.resize(1600);
    expect(badges(page.rows()[0])).toEqual({ shown: TYPES.length, more: null });
  });

  test("the agent line does not change what fits", async () => {
    const one = await openWith([item(1)], [CLAUDE]);
    const two = await openWith([item(1)], [CLAUDE, CODEX]);
    expect(badges(two.rows()[0])).toEqual(badges(one.rows()[0]));
  });

  test("all rows are measured together, and not again for a height change", async () => {
    const page = await openWith(Array.from({ length: 50 }, (_, n) => item(n)));
    page.world.log = [];
    page.resize(500);
    expect(page.world.log.slice(1).join("").replace(/(.)\1+/g, "$1")).toBe("rwrw");
    page.world.log = [];
    page.resize(500);
    expect(page.world.log).toEqual(["r"]);
  });

  test("a poll with the same data does not replace the timeline", async () => {
    const page = await openWith(MIXED, [CLAUDE, CODEX]);
    const writes = page.timeline.htmlWrites;
    page.resize(700);
    await page.poll();
    expect(page.timeline.htmlWrites).toBe(writes);
  });

  test("+N opens its own row, stays open with focus over a redraw, and closes", async () => {
    const page = await openWith([item(1), item(2)]);
    page.resize(320);
    page.pressMore(1);
    expect(page.rows().map(rowState)).toEqual([["is-fitted"], ["is-open"]]);
    expect(badges(page.rows()[1])).toEqual({ shown: TYPES.length, more: UI.typesLess });
    page.rows()[1].querySelector(".tl-more").focus();
    await page.show([item(9), item(1), item(2)]);
    expect(page.rows().map(rowState)).toEqual([["is-fitted"], ["is-fitted"], ["is-open"]]);
    expect(page.world.active).toBe(page.rows()[2].querySelector(".tl-more"));
    page.pressMore(2);
    expect(rowState(page.rows()[2])).toEqual(["is-fitted"]);
  });

  test("long project names give way or wrap, short ones are never cut", async () => {
    const long = "p".repeat(80);
    const page = await openWith([item(1, { project: long }), item(2, { project: long.slice(0, 50), types: ["bugfix"] })]);
    page.resize(320);
    expect(badges(page.rows()[0]).shown).toBe(1);
    expect([rowState(page.rows()[1]), badges(page.rows()[1])]).toEqual([["is-wrapped"], { shown: 1, more: null }]);
    await page.show([item(3, { project: "platform-core", types: ["security_alert_long_type_name", "another_long_type_name"] })]);
    page.resize(250);
    expect(badges(page.rows()[0])).toEqual({ shown: 0, more: "+2" });
  });

  test("badges are fitted again once the web font is in", async () => {
    const page = await openWith([item(1)]);
    const before = badges(page.rows()[0]).shown;
    page.world.charWidth = 9;
    page.world.onFontLoad();
    page.world.frames.splice(0).forEach((run) => run());
    expect(badges(page.rows()[0]).shown).toBeLessThan(before);
  });
});
