import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Recognizes the app's own generation calls in the claude-mem DB.
//
// A generation call that claude-mem records becomes a session whose
// user_prompt is one of this app's prompt templates with the placeholders
// filled in. Those sessions are not the user's work. The calls are kept out of
// claude-mem today (src/generator), but this app's predecessor claude-with-me
// recorded them until its v1.2.x, the same database is still read, and a CLI
// may record a call despite the switches. They are matched by the full
// template text — every fixed sentence of the template must appear, in order,
// from the start of the prompt — so an ordinary user prompt cannot match by
// accident.
//
// Sources: every prompt in i18n/*.json (current templates) plus
// i18n/legacy-prompts.json (previous wordings, kept for history).
//
// Matching rules:
// - A leading placeholder (user name) is limited to one short line, so the
//   template cannot be found "somewhere inside" an unrelated prompt.
// - The fixed text after the LAST placeholder is optional only when that
//   placeholder is a long list (task log, project names): those prompts were
//   long enough for claude-mem to store only a prefix (observed up to 15k
//   chars). Every other template must match to its last sentence; otherwise a
//   short one shrinks to a few words that ordinary prompts start with too.
// - A prompt that still contains a literal {{placeholder}} is never the
//   app's own call (the app always fills them), so a developer pasting a
//   template into a real session is not hidden.

const I18N_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "i18n");
const PLACEHOLDER = /\{\{\w+\}\}/;
const LONG_PLACEHOLDERS = new Set(["taskLog", "projects"]);

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function templateToRegex(template) {
  const parts = template.split(new RegExp(PLACEHOLDER.source, "g")).map(escapeRegex);
  const leading = parts[0] === "" ? "[^\\n]{1,80}" : "";
  const body = parts.slice(parts[0] === "" ? 1 : 0);
  const lastPlaceholder = [...template.matchAll(/\{\{(\w+)\}\}/g)].at(-1)?.[1];
  const mayBeCut = body.length > 1 && LONG_PLACEHOLDERS.has(lastPlaceholder);
  const required = mayBeCut ? body.slice(0, -1) : body;
  return new RegExp("^" + leading + required.join("[\\s\\S]*?"));
}

function loadTemplates() {
  const templates = new Set();
  let files = [];
  try { files = readdirSync(I18N_DIR).filter((f) => f.endsWith(".json")); } catch { return []; }
  for (const file of files) {
    let data;
    try { data = JSON.parse(readFileSync(join(I18N_DIR, file), "utf-8")); } catch { continue; }
    const prompts = data?.prompts;
    if (prompts && typeof prompts === "object") {
      // Only real templates: short helper strings (noProjects etc.) are not prompts.
      for (const v of Object.values(prompts)) if (typeof v === "string" && PLACEHOLDER.test(v) && v.length >= 40) templates.add(v);
    }
    if (Array.isArray(data?.templates)) {
      for (const t of data.templates) if (typeof t?.template === "string" && t.template.trim()) templates.add(t.template);
    }
  }
  return [...templates];
}

const TEMPLATE_REGEXES = loadTemplates().map(templateToRegex);

export function isSelfReferentialPrompt(userPrompt) {
  if (typeof userPrompt !== "string" || userPrompt.length === 0) return false;
  if (PLACEHOLDER.test(userPrompt)) return false;
  return TEMPLATE_REGEXES.some((re) => re.test(userPrompt));
}

export const selfRefTemplateCount = TEMPLATE_REGEXES.length;
