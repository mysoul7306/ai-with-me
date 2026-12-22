import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { adapters } from "./generator/adapters/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const I18N_DIR = join(__dirname, "..", "i18n");

function readLanguage(language) {
  return JSON.parse(readFileSync(join(I18N_DIR, `${language}.json`), "utf-8"));
}

// English is the base: a language file that lacks a key (one written for an
// earlier version, or a partial translation) shows the English text for it.
function loadI18n(language) {
  const base = readLanguage("en");
  if (language === "en") return base;
  let chosen;
  try {
    chosen = readLanguage(language);
  } catch {
    console.warn(`[i18n] ${language}.json could not be read, falling back to en.json`);
    return base;
  }
  return Object.fromEntries(Object.keys(base).map((group) => [group, { ...base[group], ...chosen[group] }]));
}

export function interpolate(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars[key] ?? ""));
}

// Fills only the placeholders it is given; the others stay as they are for
// whoever fills them later (the page fills {{userName}}, {{count}}, ...).
export function fill(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key) => (Object.hasOwn(vars, key) ? String(vars[key]) : whole));
}

// The ui strings name the narrator: the AI behind config.generator.cli.
function withNarrator(texts) {
  const narrator = adapters[config.generator.cli];
  const vars = { aiName: narrator.name, cliName: narrator.cliName };
  return { ...texts, ui: Object.fromEntries(Object.entries(texts.ui).map(([key, text]) => [key, typeof text === "string" ? fill(text, vars) : text])) };
}

export const t = withNarrator(loadI18n(config.language ?? "en"));
