// Text helpers shared by everything that crosses the generator CLI boundary.

// Lone UTF-16 surrogates (from an emoji cut mid-pair) make model APIs reject
// the whole request with 400. Strip them from anything sent to or read from a CLI.
export function sanitizeSurrogates(text) {
  const s = String(text ?? "");
  if (typeof s.toWellFormed === "function") return s.toWellFormed().replaceAll("\uFFFD", "");
  return s
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "")
    .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

// Applies sanitizeSurrogates to every string inside a structured result.
export function sanitizeDeep(value) {
  if (typeof value === "string") return sanitizeSurrogates(value);
  if (Array.isArray(value)) return value.map(sanitizeDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitizeDeep(v)]));
  return value;
}

// Truncate by code point so an emoji pair is never split.
export function truncateText(text, max) {
  const points = Array.from(String(text ?? ""));
  return points.length > max ? points.slice(0, max).join("") + "…" : points.join("");
}

// A CLI can read "@path" in a prompt as "attach this file": Claude Code does so
// even with every tool switched off (measured with 2.1.355: an @ at the start
// of the text or after whitespace, followed by a path, a "quoted path" or
// ~/path). The prompts carry titles and summaries recorded from other work, so
// such a word could pull a local file into a card. An @ that starts a word gets
// a space after it, which leaves it readable and no longer a mention. A run of
// them ("@@/path") is taken as one: splitting it after the first would leave
// "@ @/path", a new mention.
export function neutralizeMentions(text) {
  return String(text ?? "").replace(/(^|\s)(@+)(?=[^\s@])/gu, "$1$2 ");
}
