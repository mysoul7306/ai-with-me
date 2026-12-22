import { describe, expect, test as bunTest } from "bun:test";
import { createSandbox } from "./support/sandbox.js";

// src/config.js reads config.json when it is imported, so each configuration
// is loaded in a process of its own.
// Older Bun (1.2.0) has no test.concurrent: there they run one by one.
const test = bunTest.concurrent ?? bunTest;

async function load(config, { raw = null } = {}) {
  const sandbox = createSandbox({ config, db: false });
  try {
    if (raw !== null) await Bun.write(`${sandbox.root}/app/config.json`, raw);
    const { results, warnings, exitCode, stderr } = await sandbox.probe([{ from: "src/config.js", get: "config" }]);
    return { config: results?.[0], warnings, exitCode, stderr, root: sandbox.root };
  } finally {
    await sandbox.remove();
  }
}
const about = (warnings, text) => warnings.filter((w) => w.includes(text));

describe("generator", () => {
  test("claude is the default, with its own command and models", async () => {
    const { config, warnings } = await load({ generator: { command: undefined } });
    expect(config.generator).toEqual({ cli: "claude", command: "claude", modelPriority: ["sonnet", "opus"], timeoutMs: 120000, maxConcurrent: 2, includeUserContext: true });
    expect(warnings).toEqual([]);
  });

  test.each([[["/opt/claude"]], [7], ["  "]])("command %j is not a command: the CLI's own name is used, with a warning", async (command) => {
    const { config, warnings } = await load({ generator: { command } });
    expect(config.generator.command).toBe("claude");
    expect(about(warnings, "generator.command=")).toHaveLength(1);
  });

  test.each([["codex", "codex"], ["gemini", "gemini"], ["antigravity", "agy"], [" Codex ", "codex"]])("cli %j runs %s with the CLI's default model", async (cli, command) => {
    const { config } = await load({ generator: { cli, command: undefined } });
    expect(config.generator).toMatchObject({ cli: cli.trim().toLowerCase(), command, modelPriority: [] });
  });

  test.each(["chatgpt", "", "constructor"])("an unknown cli (%j) gives the default and a warning", async (cli) => {
    const { config, warnings } = await load({ generator: { cli } });
    expect(config.generator.cli).toBe("claude");
    expect(about(warnings, "generator.cli=")).toHaveLength(1);
  });

  test("a cli that is not text is not taken silently", async () => {
    const { config, warnings } = await load({ generator: { cli: ["codex"] } });
    expect(config.generator.cli).toBe("claude");
    expect(about(warnings, "generator.cli")).toHaveLength(1);
  });

  test("an empty modelPriority means the CLI's default model", async () => {
    const { config, warnings } = await load({ generator: { modelPriority: [] } });
    expect(config.generator.modelPriority).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test.each([["a string", "opus"], ["an empty name", ["opus", " "]], ["a number", [5]]])("a modelPriority with %s gives the default and a warning", async (_name, modelPriority) => {
    const { config, warnings } = await load({ generator: { modelPriority } });
    expect(config.generator.modelPriority).toEqual(["sonnet", "opus"]);
    expect(about(warnings, "generator.modelPriority")).toHaveLength(1);
  });

  test("numbers out of range give the default and a warning each", async () => {
    const { config, warnings } = await load({ generator: { timeoutMs: 5, maxConcurrent: 99, includeUserContext: "no" } });
    expect(config.generator).toMatchObject({ timeoutMs: 120000, maxConcurrent: 2, includeUserContext: true });
    expect(warnings).toHaveLength(3);
  });

  test("a command with arguments is warned about; ~ is expanded", async () => {
    expect(about((await load({ generator: { command: "claude --print" } })).warnings, "run without a shell")).toHaveLength(1);
    const { config, root } = await load({ generator: { command: "~/bin/claude" } });
    expect(config.generator.command).toBe(`${root}/home/bin/claude`);
  });
});

describe("a config from claude-with-me", () => {
  const claude = { modelPriority: ["opus"], cliPath: "/opt/claude", timeoutMs: 60000, maxConcurrent: 1, includeUserContext: false };

  test("its claude section is read as the generator, with a notice", async () => {
    const { config, warnings } = await load({ claude });
    expect(config.generator).toEqual({ cli: "claude", command: "/opt/claude", modelPriority: ["opus"], timeoutMs: 60000, maxConcurrent: 1, includeUserContext: false });
    expect(warnings).toEqual([expect.stringContaining('"claude" is now "generator"')]);
  });

  test("warnings name the section the user wrote", async () => {
    const { warnings } = await load({ claude: { timeoutMs: 1 } });
    expect(about(warnings, "claude.timeoutMs")).toHaveLength(1);
  });

  test("generator wins when both are there", async () => {
    const { config, warnings } = await load({ claude, generator: { cli: "codex", command: "codex" } });
    expect(config.generator).toMatchObject({ cli: "codex", command: "codex", modelPriority: [] });
    expect(warnings).toEqual([expect.stringContaining('"claude" is ignored')]);
  });
});

describe("journey", () => {
  test("every agent is shown by default", async () => {
    const { config } = await load({});
    expect(config.journey).toMatchObject({ agents: [], agentLabels: {}, historyLimit: 20, excludedProjectNames: ["observer-sessions"] });
  });

  test("agents: names are lower-cased, bad entries dropped one by one", async () => {
    const { config, warnings } = await load({ journey: { agents: ["Codex", " gemini ", "", 7] } });
    expect(config.journey.agents).toEqual(["codex", "gemini"]);
    expect(warnings).toEqual([expect.stringContaining("journey.agents: 2")]);
  });

  test("agents: one name may be written without the list", async () => {
    expect((await load({ journey: { agents: "codex" } })).config.journey.agents).toEqual(["codex"]);
  });

  test("agentLabels: pairs of names; the rest is dropped with a warning", async () => {
    const { config, warnings } = await load({ journey: { agentLabels: { "My-Tool": " My Tool ", other: "", third: 3 } } });
    expect(config.journey.agentLabels).toEqual({ "my-tool": "My Tool" });
    expect(warnings).toEqual([expect.stringContaining("journey.agentLabels: 2")]);
    expect((await load({ journey: { agentLabels: ["x"] } })).config.journey.agentLabels).toEqual({});
  });
});

describe("the file", () => {
  test("a key the app does not know is reported with its path", async () => {
    const { warnings } = await load({ generator: { modelPriorty: ["opus"] }, colour: "red" });
    expect(warnings).toEqual(expect.arrayContaining([expect.stringContaining('"generator.modelPriorty"'), expect.stringContaining('"colour"')]));
  });

  test("without a name, a role or valid JSON the app does not start", async () => {
    expect(await load({ userName: "" })).toMatchObject({ exitCode: 1 });
    expect(await load({}, { raw: "{ not json" })).toMatchObject({ exitCode: 1 });
  });

  test("a language without a file falls back to English", async () => {
    const { config, warnings } = await load({ language: "xx" });
    expect(config.language).toBe("en");
    expect(about(warnings, "language=")).toHaveLength(1);
  });
});

describe("the example file", () => {
  bunTest("config.json.example loads without a warning", async () => {
    const raw = await Bun.file(new URL("../config.json.example", import.meta.url)).text();
    const { config, warnings, exitCode } = await load({}, { raw });
    expect(exitCode).toBe(0);
    expect(warnings).toEqual([]);
    expect(config.host).toBe("127.0.0.1");
  });
});

describe("host", () => {
  test.each([[0], [["0.0.0.0"]], [""], [null]])("%j is not a host: local connections only, with a warning that names it", async (host) => {
    const { config, warnings } = await load({ host });
    expect(config.host).toBe("127.0.0.1");
    expect(about(warnings, "host=")).toHaveLength(1);
  });

  test("a name is taken as it is written, lower case, with no warning", async () => {
    const { config, warnings } = await load({ host: " Box.Local " });
    expect(config.host).toBe("box.local");
    expect(about(warnings, "host")).toEqual([]);
  });
});

// config.json.example used to list Claude Code's models; copied with only
// "cli" changed, they went to the other CLI, which refused every call.
describe("model names that belong to another CLI", () => {
  test("the example file with only cli changed asks that CLI for its own default model", async () => {
    const example = await Bun.file(new URL("../config.json.example", import.meta.url)).text();
    const { config, warnings } = await load({}, { raw: example.replace('"cli": "claude"', '"cli": "codex"') });
    expect(config.generator).toMatchObject({ cli: "codex", modelPriority: [] });
    expect(warnings).toEqual([]);
  });

  test("they are left out with a warning each, and the other names stay", async () => {
    const { config, warnings } = await load({ generator: { cli: "codex", modelPriority: ["sonnet", "my-model", "opus"] } });
    expect(config.generator.modelPriority).toEqual(["my-model"]);
    expect(about(warnings, "model name and is left out for Codex CLI")).toHaveLength(2);
  });

  test("when nothing else is listed, the CLI's default model is used", async () => {
    const { config } = await load({ generator: { cli: "gemini", modelPriority: ["sonnet", "opus"] } });
    expect(config.generator.modelPriority).toEqual([]);
  });

  test("they stay where they belong", async () => {
    const { config, warnings } = await load({ generator: { cli: "claude", modelPriority: ["opus", "sonnet"] } });
    expect(config.generator.modelPriority).toEqual(["opus", "sonnet"]);
    expect(warnings).toEqual([]);
  });
});

describe("a config carried over from claude-with-me", () => {
  const person = { userName: "Alex", role: "Engineer", avatar: "A" };

  test("claude.model is still the model tried first", async () => {
    const { config, warnings } = await load({}, { raw: JSON.stringify({ ...person, claude: { model: "opus" } }) });
    expect(config.generator).toMatchObject({ cli: "claude", modelPriority: ["opus", "sonnet"] });
    expect(about(warnings, "unknown")).toEqual([]);
    expect(about(warnings, '"claude" is now "generator"')).toHaveLength(1);
  });

  test("claude.modelPriority wins over claude.model", async () => {
    const { config } = await load({}, { raw: JSON.stringify({ ...person, claude: { model: "opus", modelPriority: ["sonnet"] } }) });
    expect(config.generator.modelPriority).toEqual(["sonnet"]);
  });

  test("a generator written as a name is read as that cli, and says so", async () => {
    const { config, warnings } = await load({}, { raw: JSON.stringify({ ...person, generator: "codex" }) });
    expect(config.generator).toMatchObject({ cli: "codex", command: "codex" });
    expect(about(warnings, '"generator" is a section')).toHaveLength(1);
  });
});
