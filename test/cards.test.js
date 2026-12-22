import { describe, expect, test as bunTest } from "bun:test";
import en from "../i18n/en.json";
import { DAY, HOUR, toldSession } from "./support/mem-db.js";
import { createSandbox } from "./support/sandbox.js";

// server.js itself with a small database and the fake CLI. What the narrator
// was told is read from the prompts the fake CLI recorded.
// Older Bun (1.2.0) has no test.concurrent: there they run one by one.
const test = bunTest.concurrent ?? bunTest;

const CARDS = ["profile", "relationship", "philosophy", "voice", "mood"];
const LOG_CARDS = ["profile", "relationship", "voice", "mood"];
// A piece of text only that card's prompt has.
const PROMPT_MARKS = { profile: '"traits"', relationship: '"userToAi"', philosophy: '"quote"', voice: "small space for", mood: '"mood"', weekly: "grouped by project" };
const now = Date.now();

// Seven days before now is always inside last week or this one; one session per
// day for two weeks puts some in last week whatever day it is.
const fortnight = (agentOf) => Array.from({ length: 14 }, (_, i) => toldSession({
  id: `s-${i}`, agent: agentOf(i), project: i % 2 ? "atlas" : "pulse", title: `Task number ${i}`, done: `Result ${i}.`, startedAt: now - i * DAY - HOUR,
}));
const claudeOnly = fortnight(() => "claude");
const mixed = fortnight((i) => ["claude", "codex", "antigravity-cli"][i % 3]);

async function withServer({ config, sessions = [], db, env }, use) {
  const sandbox = createSandbox({ config, db });
  try {
    if (sessions.length > 0) sandbox.db.add(...sessions);
    return await use(await sandbox.startServer({ env }), sandbox);
  } finally {
    await sandbox.remove();
  }
}

// Every prompt of one page load, by card.
async function promptsFor(options) {
  return withServer(options, async (server, sandbox) => {
    const cards = Object.fromEntries(await Promise.all(CARDS.map(async (card) => [card, await server.get(`/api/${card}?wait=1`)])));
    const journey = await server.get("/api/journey?wait=1");
    const prompts = sandbox.calls().map((c) => c.prompt);
    const byCard = Object.fromEntries(Object.entries(PROMPT_MARKS).map(([card, mark]) => [card, prompts.find((p) => p.includes(mark))]));
    return { cards, journey, prompts: byCard, calls: sandbox.calls() };
  });
}

describe("what the narrator is told", () => {
  test("its own sessions only: no agent names and no note about them", async () => {
    const { cards, journey, prompts } = await promptsFor({ sessions: claudeOnly });
    expect(journey.weeklySummary.text).toContain("**atlas**");
    expect(journey.projectEmojis).toEqual({ atlas: "🗺️", pulse: "💗" });
    for (const card of CARDS) {
      expect(cards[card]).toMatchObject({ cached: false, generatedBy: "sonnet" });
      expect(prompts[card]).toContain("Alex");
      expect(prompts[card]).not.toContain("AI coding tool");
      expect(prompts[card]).not.toContain("Claude Code");
      expect(prompts[card]).not.toContain("{{");
    }
    for (const card of LOG_CARDS) expect(prompts[card]).toMatch(/^- \[\d{4}-\d\d-\d\d · pulse\] Task number 0 — Result 0\.$/m);
    expect(prompts.weekly).not.toContain("AI coding tool");
    expect(prompts.weekly).toMatch(/^(atlas|pulse): Task number \d+ \(Result \d+\.\)$/m);
  });

  test("several tools: every line names its tool, and the note says who is who", async () => {
    const { prompts } = await promptsFor({ sessions: mixed });
    for (const card of CARDS) {
      expect(prompts[card]).toContain("recorded with these AI coding tools: Claude Code (5 sessions), Codex (5 sessions), Antigravity (4 sessions).");
      expect(prompts[card]).toContain("You are Claude.");
    }
    for (const card of LOG_CARDS) {
      const log = prompts[card].split("\n").filter((l) => l.startsWith("- ["));
      expect(log).toHaveLength(14);
      expect(log[0]).toMatch(/^- \[[\d-]+ · pulse · Claude Code\] Task number 0/);
      expect(log[1]).toMatch(/^- \[[\d-]+ · atlas · Codex\] Task number 1/);
      expect(log[2]).toMatch(/^- \[[\d-]+ · pulse · Antigravity\] Task number 2/);
    }
    const work = prompts.weekly.split("Work log:\n")[1].split("\n");
    expect(prompts.weekly).toContain("Each line starts with the AI coding tool");
    expect(work.every((l) => /^\[(Claude Code|Codex|Antigravity)\] (atlas|pulse): Task number/.test(l))).toBe(true);
  });

  test("another narrator: its name, and the other tool's lines are named as such", async () => {
    const { cards, prompts, calls } = await promptsFor({ config: { generator: { cli: "codex" } }, sessions: claudeOnly });
    expect(calls.every((c) => c.cli === "codex")).toBe(true);
    expect(cards.mood).toMatchObject({ generatedBy: "Codex", content: { mood: "grounded" } });
    expect(prompts.relationship).toContain("between Alex and Codex");
    expect(prompts.mood).toContain("You are Codex.");
    expect(prompts.mood).toContain("· Claude Code] Task number 0");
  });

  test.each([["gemini", "Gemini"], ["antigravity", "Antigravity"]])("the page's texts name %s too", (cli, name) =>
    withServer({ config: { generator: { cli } }, sessions: claudeOnly }, async (server) => {
      const { narrator, ui } = await server.get("/api/config");
      expect(narrator).toMatchObject({ id: cli, name });
      expect(ui.sectionAiToday).toBe(`${name} Today`);
      expect(JSON.stringify(ui)).not.toMatch(/\{\{(aiName|cliName)\}\}/);
    }));

  test("a narrator that worked alone is not told about tools, whichever it is", async () => {
    const { prompts } = await promptsFor({ config: { generator: { cli: "antigravity" } }, sessions: fortnight(() => "antigravity-cli") });
    for (const card of CARDS) expect(prompts[card]).not.toContain("AI coding tool");
  });

  test("Korean: the same rules with the Korean templates", async () => {
    const korean = await withServer({ config: { language: "ko" }, sessions: mixed }, async (server, sandbox) => {
      await server.get("/api/mood?wait=1");
      return sandbox.calls().find((c) => c.prompt.includes('"mood"')).prompt;
    });
    expect(korean).toContain("AI 코딩 도구들로 기록됐어: Claude Code (5세션), Codex (5세션)");
    expect(korean).not.toContain("{{");
  });
});

describe("cards over time", () => {
  test("a second request is answered from the cache", () =>
    withServer({ sessions: claudeOnly }, async (server, sandbox) => {
      const first = await server.get("/api/mood?wait=1");
      const second = await server.get("/api/mood?wait=1");
      expect([first.cached, second.cached]).toEqual([false, true]);
      expect(second.content).toEqual(first.content);
      expect(sandbox.calls()).toHaveLength(1);
    }));

  test("a failure is reported with its reason, and is not repeated right away", () =>
    withServer({ sessions: claudeOnly, env: { FAKE_CLI_FAIL: "rate_limit" } }, async (server, sandbox) => {
      expect(await server.get("/api/mood?wait=1")).toMatchObject({ error: true, reason: "rate_limit", retryAt: expect.any(String) });
      expect(await server.get("/api/mood?wait=1")).toMatchObject({ error: true, reason: "rate_limit" });
      expect(sandbox.calls().map((c) => c.model)).toEqual(["sonnet", "opus"]);
    }));

  test("nothing to tell yet: no CLI is called", () =>
    withServer({ sessions: [{ id: "silent", startedAt: now - HOUR }] }, async (server, sandbox) => {
      for (const card of ["profile", "relationship", "philosophy", "voice"]) expect(await server.get(`/api/${card}?wait=1`)).toEqual({ empty: true, reason: "no_sessions" });
      expect(await server.get("/api/mood?wait=1")).toMatchObject({ empty: true, content: { note: en.ui.moodEmpty } });
      expect(sandbox.calls()).toEqual([]);
    }));

  // A CLI without a schema flag can answer with other key names. The card is
  // then not kept (it would sit there with empty slots until next week).
  test("a relationship answer with other key names is not kept as a card", () =>
    withServer({ config: { generator: { cli: "codex" } }, sessions: claudeOnly, env: { FAKE_CLI_ANSWER: '{"user_to_ai":"lead","ai_to_user":"pair","bond":"steady","keywords":["a"]}' } }, async (server) => {
      const card = await server.get("/api/relationship?wait=1");
      expect(card).toMatchObject({ error: true, reason: "format" });
      expect(card.content).toBeUndefined();
    }));

  // A CLI without a schema may answer the emoji prompt with a plain map.
  test.each(['{"emojis":{"atlas":"🗺️"}}', '{"emojis":[null]}'])("an emoji answer in another shape (%s) does not stop the server", (answer) =>
    withServer({ config: { generator: { cli: "codex" } }, sessions: claudeOnly, env: { FAKE_CLI_ANSWER: answer } }, async (server, sandbox) => {
      expect((await server.get("/api/journey")).history).toHaveLength(14);
      const asked = () => sandbox.calls().some((c) => c.prompt.includes('"emojis"'));
      for (let i = 0; i < 100 && !asked(); i++) await Bun.sleep(20);
      expect(asked()).toBe(true);
      await Bun.sleep(150);
      expect(server.alive()).toBe(true);
    }));
});
