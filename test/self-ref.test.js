import { describe, expect, test } from "bun:test";
import en from "../i18n/en.json";
import ko from "../i18n/ko.json";
import legacy from "../i18n/legacy-prompts.json";
import { isSelfReferentialPrompt } from "../src/self-ref.js";

const TASK_LOG = "- [2026-01-05 · atlas] Geo-fence opt-out — Shipped (v2.4).\n- [2026-01-04 · pulse] Runbook — Two false positives.";
const VALUES = {
  userName: "Alex", role: "Software Engineer", aiName: "Codex", taskLog: TASK_LOG, projectList: "atlas, pulse", projects: "atlas, pulse",
  startDate: "2026-01-05", endDate: "2026-01-11", agentsNote: "\nThis journey was recorded with these AI coding tools: Codex (3 sessions).",
};
const fillWith = (values) => (template) => template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? "42");
const fill = fillWith(VALUES);

const isTemplate = ([, text]) => /\{\{\w+\}\}/.test(text);
const current = [["en", en], ["ko", ko]].flatMap(([language, file]) => Object.entries(file.prompts).filter(isTemplate).map(([key, text]) => [`${language}.${key}`, text]));
const previous = legacy.templates.map((t) => [`${t.file} ${t.key} (${t.commit})`, t.template]);

describe("the app's own calls", () => {
  test.each(current)("%s", (_name, template) => {
    expect(isSelfReferentialPrompt(fill(template))).toBe(true);
    expect(isSelfReferentialPrompt(fillWith({ ...VALUES, agentsNote: "" })(template))).toBe(true);
  });

  test.each(previous)("earlier wording: %s", (_name, template) => {
    expect(isSelfReferentialPrompt(fill(template))).toBe(true);
  });

  test.each(current.filter(([, text]) => /\{\{taskLog\}\}/.test(text)))("%s, cut inside its task log", (_name, template) => {
    const filled = fill(template);
    expect(isSelfReferentialPrompt(filled.slice(0, filled.indexOf("Geo-fence")))).toBe(true);
  });
});

describe("the user's own prompts", () => {
  test.each([
    ["an ordinary request", "Please look at the failing build and tell me what broke."],
    ["a request in Korean", "빌드가 왜 실패하는지 봐줘."],
    ["a request that starts like a card", "Write a profile for Alex in JSON. Then save it to profile.json."],
    ["empty", ""],
    ["missing", null],
  ])("%s", (_name, prompt) => {
    expect(isSelfReferentialPrompt(prompt)).toBe(false);
  });

  test.each(current)("%s with its placeholders still in it", (_name, template) => {
    expect(isSelfReferentialPrompt(template)).toBe(false);
    // One left over is enough: the app always fills them all.
    expect(isSelfReferentialPrompt(`${fill(template)}\n{{userName}}`)).toBe(false);
  });

  test.each(current)("%s quoted inside a longer request", (_name, template) => {
    expect(isSelfReferentialPrompt(`Can you improve this prompt?\n\n${fill(template)}`)).toBe(false);
  });
});
