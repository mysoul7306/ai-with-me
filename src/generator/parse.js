// Output parsing shared by the generator adapters. Pure functions, no config.

export function firstLine(text, max = 300) {
  return String(text ?? "").trim().split("\n")[0].slice(0, max);
}

// A multi-line error (an API error body printed as indented JSON) on one line,
// so the reason is still readable and still there for the failure classifier.
export function oneLine(text, max = 300) {
  return String(text ?? "").trim().replace(/\s+/g, " ").slice(0, max);
}

function parseObject(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

// A CLI that prints one JSON document: the whole output, or the last line that
// parses when something else was printed before it.
export function lastJsonObject(stdout) {
  const text = String(stdout ?? "").trim();
  if (!text) return null;
  const whole = parseObject(text);
  if (whole) return whole;
  for (const line of text.split("\n").reverse()) {
    const obj = parseObject(line.trim());
    if (obj) return obj;
  }
  return null;
}

// A CLI that prints one JSON event per line (JSONL): every line that parses.
export function jsonLines(stdout) {
  return String(stdout ?? "").split("\n").map((line) => parseObject(line.trim())).filter(Boolean);
}

// The JSON object inside a model's text answer, for CLIs that cannot enforce a
// schema themselves: the answer as it is, the body of a ```json fence, or the
// span from the first "{" to the last "}".
export function jsonFromAnswer(text) {
  const answer = String(text ?? "").trim();
  if (!answer) return null;
  const whole = parseObject(answer);
  if (whole && !Array.isArray(whole)) return whole;
  const fence = answer.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  if (fence) {
    const fenced = parseObject(fence[1].trim());
    if (fenced && !Array.isArray(fenced)) return fenced;
  }
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start !== -1 && end > start) {
    const span = parseObject(answer.slice(start, end + 1));
    if (span && !Array.isArray(span)) return span;
  }
  return null;
}

// "1.2.3" out of whatever `--version` prints.
export function versionOf(text) {
  const m = String(text ?? "").match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : null;
}

export function compareVersions(a, b) {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d !== 0) return d; }
  return 0;
}
