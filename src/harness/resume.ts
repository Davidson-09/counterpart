import { execFileSync } from "node:child_process";

/**
 * Picking up where a stopped build left off. The worker commits "<task id>: green" in the agent's workspace after every task that
 * passed, so the workspace's own history says which tasks are done. Nothing else has to be remembered.
 */
export function committedTasks(workdir: string): Set<string> {
  const done = new Set<string>();
  let log = "";
  try { log = execFileSync("git", ["log", "--format=%s"], { cwd: workdir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return done; }
  for (const line of log.split("\n")) { const m = /^(.+): green$/.exec(line.trim()); if (m) done.add(m[1]!); }
  return done;
}

export const pendingTasks = <T extends { id: string }>(tasks: T[], done: Set<string>): T[] => tasks.filter((t) => !done.has(t.id));

export const waveIsDone = (tasks: { id: string }[], done: Set<string>): boolean => tasks.length > 0 && tasks.every((t) => done.has(t.id));
