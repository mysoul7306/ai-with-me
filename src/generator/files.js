import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";

function currentContent(path) {
  try {
    return lstatSync(path).isFile() ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

// Files an adapter needs on disk for its call (a policy the CLI reads by
// path). Checked before every call: the cache folder may have been cleaned.
// A file is never truncated in place. Calls run side by side, so another
// call's CLI may be reading it right now, and a policy the CLI cannot read is
// ignored. Unchanged content is left alone; anything else is written to a
// temporary file and renamed over the target, so a reader sees one complete
// version or the other.
export function writeAdapterFiles(files) {
  for (const { path, content } of files ?? []) {
    if (currentContent(path) === content) continue;
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(temporary, content, { mode: 0o600, flag: "wx" });
    renameSync(temporary, path);
  }
}
