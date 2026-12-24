import { spawn, type ChildProcess } from "node:child_process";
import { openSync } from "node:fs";

/** A program started in the background: its id, a promise of its exit code, and a way to stop it. */
export type Child = { pid: number; done: Promise<number>; kill(): void };

/**
 * Starts a program in a process group of its own, output to a log file. kill() ends the whole group: the program and everything it
 * started (npx, tsx, the AI tool and what that runs), not only the top one. Only programs this function started are ever signalled.
 */
export function spawnGroup(file: string, args: string[], o: { cwd: string; logFile: string; /** Replaces the whole environment when given. */ env?: Record<string, string> }): Child {
  const fd = openSync(o.logFile, "a");
  const c: ChildProcess = spawn(file, args, { cwd: o.cwd, stdio: ["ignore", fd, fd], detached: true, ...(o.env ? { env: o.env } : {}) });
  let ended = false;
  const done = new Promise<number>((res) => {
    c.on("exit", (code, sig) => { ended = true; res(code ?? (sig ? 143 : 1)); });
    c.on("error", () => { ended = true; res(127); });
  });
  const kill = () => {
    if (ended || !c.pid) return;
    try { process.kill(-c.pid, "SIGTERM"); } catch { try { c.kill("SIGTERM"); } catch { /* already gone */ } }
    // A program that ignores the polite signal is ended after a few seconds.
    setTimeout(() => { if (!ended && c.pid) { try { process.kill(-c.pid, "SIGKILL"); } catch { /* gone */ } } }, 5000).unref();
  };
  return { pid: c.pid ?? 0, done, kill };
}
