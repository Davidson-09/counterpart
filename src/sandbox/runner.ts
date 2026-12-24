import { spawn } from "node:child_process";
import { appendAudit } from "../audit/audit";
import type { TenantStore } from "../store/store";
import { checkChanges, dockerArgs, scanUntrusted, type Job } from "./policy";

export type RunOutcome = { exitCode: number; changedFiles: string[]; blockedHosts: string[]; stdout?: string };
/** The "runner": where a job runs. Docker is the default; anything with this shape (a CI job, a remote box) can replace it. */
export interface Runner { run(job: Job): Promise<RunOutcome> }

export const fakeRunner = (fn: (j: Job) => RunOutcome): Runner => ({ run: async (j) => fn(j) });

/** Runs `docker run` with the locked-down arguments. The caller supplies how changed files and blocked hosts are found. */
export function dockerRunner(o: { changedFiles: (j: Job) => Promise<string[]>; blockedHosts: () => string[]; dockerBin?: string }): Runner {
  return {
    async run(j) {
      const args = dockerArgs(j);
      let out = "";
      const code = await new Promise<number>((res) => {
        const p = spawn(o.dockerBin ?? "docker", args, { stdio: ["ignore", "pipe", "inherit"] });
        p.stdout.on("data", (d: Buffer) => { out += d.toString(); process.stdout.write(d); });
        const timer = setTimeout(() => p.kill("SIGKILL"), j.timeoutSec * 1000);
        p.on("exit", (c) => { clearTimeout(timer); res(c ?? 1); });
        p.on("error", () => { clearTimeout(timer); res(127); });
      });
      return { exitCode: code, changedFiles: await o.changedFiles(j), blockedHosts: o.blockedHosts(), stdout: out };
    },
  };
}

export type JobReport = { accepted: boolean; exitCode: number; outside: string[]; blockedHosts: string[]; stdout: string };

/** Run a job and audit it. The result is accepted only if every changed file is one the task was allowed to change. */
export async function runJob(runner: Runner, job: Job, o: { tenant: TenantStore; actor: string; untrusted: { source: string; text: string }[]; now: number }): Promise<JobReport> {
  const log = (action: string, target: string, detail?: Record<string, unknown>) => appendAudit(o.tenant, { at: o.now, actor: o.actor, action, target, ...(detail ? { detail } : {}) });
  for (const u of o.untrusted) {
    const f = scanUntrusted(u.text);
    if (f.length) await log("sandbox.untrusted-flagged", u.source, { findings: f });
  }
  await log("sandbox.run", job.command.join(" "), { image: job.image, allowedHosts: job.allowedHosts });
  const out = await runner.run(job);
  for (const h of out.blockedHosts) await log("sandbox.egress-blocked", h);
  const c = checkChanges(job.allowedPaths, out.changedFiles);
  if (!c.ok) await log("sandbox.rejected-stray-edit", job.command.join(" "), { files: c.outside });
  return { accepted: c.ok && out.exitCode === 0, exitCode: out.exitCode, outside: c.outside, blockedHosts: out.blockedHosts, stdout: out.stdout ?? "" };
}

/**
 * Runs the tool directly on this machine, in the task's own git worktree. No container, so it does NOT keep the tool away from your
 * files or the network; what still holds is the after-the-fact check (only the task's files may change). Use it when the tool needs its
 * own login (Claude Code, Gemini CLI) and the Docker sandbox cannot be given credentials.
 */
export function localRunner(): Runner {
  return {
    async run(j) {
      let out = "";
      const code = await new Promise<number>((res) => {
        const [bin, ...args] = j.command;
        const p = spawn(bin!, args, { cwd: j.workdir, env: { ...process.env, ...j.env }, stdio: ["ignore", "pipe", "inherit"] });
        p.stdout.on("data", (d: Buffer) => { out += d.toString(); process.stdout.write(d); });
        const timer = setTimeout(() => p.kill("SIGKILL"), j.timeoutSec * 1000);
        p.on("exit", (c) => { clearTimeout(timer); res(c ?? 1); });
        p.on("error", () => { clearTimeout(timer); res(127); });
      });
      const status = await new Promise<string>((res) => { let s = ""; const g = spawn("git", ["status", "--porcelain", "-uall"], { cwd: j.workdir }); g.stdout.on("data", (d: Buffer) => (s += d)); g.on("close", () => res(s)); });
      const changed = status.split("\n").filter(Boolean).map((l) => l.slice(3)).filter((f) => f !== ".prompt.md" && f !== ".task.json");
      return { exitCode: code, changedFiles: changed, blockedHosts: [], stdout: out };
    },
  };
}
