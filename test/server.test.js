import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { HOUR, toldSession } from "./support/mem-db.js";
import { createSandbox } from "./support/sandbox.js";

const now = Date.now();

describe("server.js", () => {
  let sandbox, server;
  beforeAll(async () => {
    sandbox = createSandbox({ config: { journey: { historyLimit: 2 } } });
    sandbox.db.add(
      toldSession({ id: "c1", agent: "claude", startedAt: now - HOUR }),
      toldSession({ id: "c2", agent: "claude", startedAt: now - 2 * HOUR }),
      toldSession({ id: "c3", agent: "claude", startedAt: now - 3 * HOUR }),
      toldSession({ id: "g1", agent: "gemini-cli", project: "ledger", startedAt: now - 4 * HOUR })
    );
    server = await sandbox.startServer();
  });
  afterAll(() => sandbox.remove());

  test("journey: the newest rows, and every agent to filter by", async () => {
    const journey = await server.get("/api/journey");
    expect(journey.history.map((h) => h.id)).toEqual(["c1", "c2"]);
    expect(journey.agents.map((a) => [a.id, a.sessions])).toEqual([["claude", 3], ["gemini", 1]]);
    expect(journey.agent).toBeNull();
  });

  test("journey?agent= narrows the rows, not the list of agents", async () => {
    const journey = await server.get("/api/journey?agent=Gemini-CLI");
    expect(journey.history.map((h) => h.id)).toEqual(["g1"]);
    expect(journey.agent).toBe("gemini");
    expect(journey.agents).toHaveLength(2);
  });

  test("stats", async () => {
    expect(await server.get("/api/stats")).toMatchObject({ totalSessions: 4, projects: ["atlas", "ledger"], db: { available: true } });
  });

  test("a request under another host name is refused", async () => {
    const response = await fetch(`${server.url}/api/stats`, { headers: { Host: "evil.example" } });
    expect(response.status).toBe(421);
  });

  test("an unknown route answers JSON", async () => {
    const response = await fetch(`${server.url}/api/nope`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: true, reason: "not_found" });
  });
});

test("without a claude-mem database the server runs and says so", async () => {
  const sandbox = createSandbox({ db: false });
  try {
    const server = await sandbox.startServer();
    expect(await server.get("/api/journey")).toMatchObject({ error: true, reason: "db", kind: "missing" });
    expect(await server.get("/api/mood?wait=1")).toMatchObject({ error: true, reason: "db" });
    expect(sandbox.calls()).toEqual([]);
  } finally {
    await sandbox.remove();
  }
});
