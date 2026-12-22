import { describe, expect, test } from "bun:test";
import { compareVersions, firstLine, jsonFromAnswer, jsonLines, lastJsonObject, versionOf } from "../src/generator/parse.js";
import { neutralizeMentions } from "../src/text.js";

const CARD = { mood: "calm", note: "A {quiet} day" };
const JSON_TEXT = JSON.stringify(CARD);

describe("jsonFromAnswer", () => {
  test.each([
    ["the answer as it is", JSON_TEXT],
    ["pretty-printed", JSON.stringify(CARD, null, 2)],
    ["whitespace around it", `\n\n  ${JSON_TEXT}  \n`],
    ["a json fence", `\`\`\`json\n${JSON_TEXT}\n\`\`\``],
    ["a fence without a language", `\`\`\`\n${JSON_TEXT}\n\`\`\``],
    ["a fence with text around it", `Here you go:\n\n\`\`\`json\n${JSON.stringify(CARD, null, 2)}\n\`\`\`\nAnything else?`],
    ["text before and after", `Sure! ${JSON_TEXT} Hope that helps.`],
  ])("reads the object: %s", (_name, answer) => {
    expect(jsonFromAnswer(answer)).toEqual(CARD);
  });

  test.each([
    ["nothing", ""],
    ["null", null],
    ["undefined", undefined],
    ["plain text", "I would rather talk about it."],
    ["a cut-off object", '{ "mood": "calm", "note": "A qui'],
    ["an array of values", "[1, 2, 3]"],
    ["an array of objects", '[{ "a": 1 }, { "b": 2 }]'],
    ["a fenced array", '```json\n["🌐", "⚙️"]\n```'],
    ["a number", "42"],
    ["a string", '"calm"'],
    ["braces that hold no JSON", "Use {name} here"],
  ])("answers null: %s", (_name, answer) => {
    expect(jsonFromAnswer(answer)).toBeNull();
  });
});

describe("CLI output", () => {
  test("lastJsonObject reads a whole document, pretty-printed or not", () => {
    expect(lastJsonObject(JSON_TEXT)).toEqual(CARD);
    expect(lastJsonObject(`${JSON.stringify(CARD, null, 2)}\n`)).toEqual(CARD);
  });

  test("lastJsonObject takes the last line that parses when other text was printed", () => {
    expect(lastJsonObject(`Update available\n{"first":1}\n${JSON_TEXT}\nbye`)).toEqual(CARD);
    expect(lastJsonObject("no json here")).toBeNull();
    expect(lastJsonObject("")).toBeNull();
  });

  test("jsonLines keeps the lines that parse, in order", () => {
    expect(jsonLines('{"n":1}\nnot json\n\n{"n":2}\r\n{"n":')).toEqual([{ n: 1 }, { n: 2 }]);
    expect(jsonLines(undefined)).toEqual([]);
  });

  test("firstLine trims, takes one line and limits its length", () => {
    expect(firstLine("\n  first \nsecond")).toBe("first ");
    expect(firstLine("x".repeat(500))).toHaveLength(300);
    expect(firstLine(null)).toBe("");
  });
});

describe("versions", () => {
  test.each([["2.1.354 (Claude Code)", "2.1.354"], ["codex-cli 0.179.0", "0.179.0"], ["1.6.1\n", "1.6.1"], ["unknown", null]])("versionOf(%j)", (text, version) => {
    expect(versionOf(text)).toBe(version);
  });

  test("compareVersions compares numbers, not text", () => {
    expect(compareVersions("2.1.99", "2.1.302")).toBeLessThan(0);
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.6.1", "1.6.1")).toBe(0);
  });
});

// The four ways Claude Code 2.1.355 attached a file from a prompt (measured
// with a real account), and the ways it did not.
describe("neutralizeMentions", () => {
  test.each([
    ["at the start", "@/etc/hosts is the file", "@ /etc/hosts is the file"],
    ["after a space", "see @/etc/hosts", "see @ /etc/hosts"],
    ["after a bullet on a new line", "log:\n- @/etc/hosts", "log:\n- @ /etc/hosts"],
    ["a quoted path", 'open @"/tmp/with space.txt"', 'open @ "/tmp/with space.txt"'],
    ["a home path", "open @~/.ssh/config", "open @ ~/.ssh/config"],
    ["a relative path or a package name", "bump @openai/codex and @src/db.js", "bump @ openai/codex and @ src/db.js"],
    ["after a tab or a no-break space", "a\t@x b\u00a0@y", "a\t@ x b\u00a0@ y"],
    ["several in a row", "@a @b", "@ a @ b"],
    ["a doubled @, which must not leave a new mention behind", "see @@/etc/hosts and @@@x", "see @@ /etc/hosts and @@@ x"],
  ])("breaks a mention %s", (_name, before, after) => {
    expect(neutralizeMentions(before)).toBe(after);
  });

  test.each([
    ["an address", "mail me at alex@example.com"],
    ["inside brackets or quotes", "(@/etc/hosts) [@x] \"@y\" '@z'"],
    ["an @ on its own", "meet @ noon"],
    ["no @ at all", "nothing to see"],
    ["empty", ""],
  ])("leaves %s as it is", (_name, text) => {
    expect(neutralizeMentions(text)).toBe(text);
  });

  test("is stable when applied twice", () => {
    const once = neutralizeMentions("see @/etc/hosts and @~/x, then @@/etc/hosts");
    expect(neutralizeMentions(once)).toBe(once);
  });

  test("leaves no @ that starts a word and is followed by one", () => {
    const out = neutralizeMentions("@@/a @@@\"b c\" x @~/d\n@@e");
    expect(out).not.toMatch(/(^|\s)@+[^\s@]/u);
  });
});
