import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeAdapterFiles } from "../src/generator/files.js";

// The Gemini adapter's policy file is what keeps tools away from the model,
// and a policy the CLI cannot read is ignored. Two calls can run side by side,
// so the file must never be seen empty or half written.
describe("adapter files", () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "awm-files-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  test("a missing file is written, readable by the owner only", () => {
    const path = join(dir, "policy.toml");
    writeAdapterFiles([{ path, content: "deny everything\n" }]);
    expect(readFileSync(path, "utf8")).toBe("deny everything\n");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["policy.toml"]);
  });

  test("unchanged content is left alone: the same file, not a rewritten one", () => {
    const path = join(dir, "policy.toml");
    writeAdapterFiles([{ path, content: "deny everything\n" }]);
    const before = statSync(path);
    writeAdapterFiles([{ path, content: "deny everything\n" }]);
    const after = statSync(path);
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);
  });

  test("other content is replaced by a new file, the old one is never truncated", () => {
    const path = join(dir, "policy.toml");
    writeFileSync(path, "allow everything\n");
    const before = statSync(path).ino;
    writeAdapterFiles([{ path, content: "deny everything\n" }]);
    expect(readFileSync(path, "utf8")).toBe("deny everything\n");
    expect(statSync(path).ino).not.toBe(before);
    expect(readdirSync(dir)).toEqual(["policy.toml"]);
  });

  test("a link in the file's place is replaced, its target is not written through", () => {
    const target = join(dir, "elsewhere.txt");
    const path = join(dir, "policy.toml");
    writeFileSync(target, "untouched\n");
    symlinkSync(target, path);
    writeAdapterFiles([{ path, content: "deny everything\n" }]);
    expect(readFileSync(target, "utf8")).toBe("untouched\n");
    expect(readFileSync(path, "utf8")).toBe("deny everything\n");
  });

  test("no files is fine", () => {
    writeAdapterFiles(undefined);
    writeAdapterFiles([]);
    expect(readdirSync(dir)).toEqual([]);
  });
});
