import { spawn } from "node:child_process";

// How long a finished CLI's output may stay open before its result is taken as
// it is, and how long a group gets between TERM and KILL.
const EXIT_GRACE_MS = 2000;
const KILL_AFTER_MS = 5000;

// Process groups of the calls that are running. Each CLI runs in a group of
// its own, so it does not end with the server unless the server ends it.
const liveGroups = new Set();

// -pid addresses the whole group. A pid of 0, 1 or "none" must never get here:
// kill(-1) would signal every process of the user.
function signalGroup(pid, signal) {
  if (!Number.isInteger(pid) || pid <= 1) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // the group is already gone
  }
}

// For the server's shutdown: ends every CLI call that is still running.
export function stopRunningCalls() {
  for (const pid of liveGroups) signalGroup(pid, "SIGKILL");
  liveGroups.clear();
}

// Runs one command with `stdin` as its input and resolves to
// { stdout, stderr, exitCode, signal, killed, spawnError }.
//
// - The command gets a process group of its own. On timeout the whole group is
//   ended: a CLI that is a launcher around another process would otherwise
//   leave the real one running (and spending) while its slot is given back.
// - "close" waits for stdout and stderr to end, and a process the CLI left
//   behind can hold them open for good. Once the CLI itself has exited, the
//   wait is short: what it printed is complete, so the result is taken as it
//   is (not as a timeout) and what is left of the group is ended.
export function runCommand(command, args, { cwd, env, stdin, timeoutMs }) {
  return new Promise((resolve) => {
    const state = { stdout: "", stderr: "", killed: false, spawnError: null };
    let child;
    try {
      child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    } catch (err) {
      resolve({ ...state, spawnError: err, exitCode: null, signal: null });
      return;
    }
    const group = child.pid;
    if (Number.isInteger(group)) liveGroups.add(group);

    let exited = null;
    let settled = false;
    let ending = false;
    let graceTimer = null;
    // A group that was told to end stays listed until its KILL went out: the
    // timer does not keep the server alive, so a server that stops in between
    // has to send it (stopRunningCalls).
    const endGroup = () => {
      if (ending) return;
      ending = true;
      signalGroup(group, "SIGTERM");
      setTimeout(() => {
        signalGroup(group, "SIGKILL");
        liveGroups.delete(group);
      }, KILL_AFTER_MS).unref?.();
    };
    const settle = (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      if (!ending) liveGroups.delete(group);
      resolve({ ...state, exitCode, signal });
    };
    const abandon = () => {
      child.stdout.destroy();
      child.stderr.destroy();
      endGroup();
      settle(exited.exitCode, exited.signal);
    };
    const timer = setTimeout(() => {
      if (exited) return abandon();
      state.killed = true;
      endGroup();
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => { state.stdout += d; });
    child.stderr.on("data", (d) => { state.stderr += d; });
    child.on("error", (err) => { state.spawnError = err; });
    child.on("exit", (exitCode, signal) => {
      exited = { exitCode, signal };
      if (state.killed) return abandon();
      graceTimer = setTimeout(abandon, EXIT_GRACE_MS);
    });
    child.on("close", settle);
    child.stdin.on("error", () => { /* the child exited early; "close" reports it */ });
    // A CLI that takes the prompt as an argument still gets its stdin closed,
    // so it never waits for input.
    child.stdin.end(stdin ?? "");
  });
}
