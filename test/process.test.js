import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand, stopRunningCalls } from "../src/generator/process.js";

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// True once the process is gone (asked for up to a second).
async function gone(pid) {
  for (let i = 0; i < 20; i += 1) {
    if (!alive(pid)) return true;
    await Bun.sleep(50);
  }
  return false;
}

// A command that answers, exits, and leaves a process behind that holds the
// output open and ignores TERM. After the short wait its group gets TERM, and
// KILL only five seconds later, from a timer that does not keep the server
// alive. A server that stops inside those five seconds must still end it.
describe("a leftover process that ignores TERM", () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "awm-proc-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  test("is still ended by the server's shutdown, right after the call came back", async () => {
    const pidFile = join(dir, "left.pid");
    const script = `(trap '' TERM; sleep 30) & echo $! > "$PID_FILE"; echo answered`;
    const result = await runCommand("/bin/sh", ["-c", script], {
      cwd: dir,
      env: { ...process.env, PID_FILE: pidFile },
      stdin: "",
      timeoutMs: 20000,
    });
    expect(result).toMatchObject({ exitCode: 0, killed: false });
    expect(result.stdout).toContain("answered");

    const left = Number(readFileSync(pidFile, "utf8"));
    expect(alive(left)).toBe(true);
    stopRunningCalls();
    expect(await gone(left)).toBe(true);
  }, 15000);
});
