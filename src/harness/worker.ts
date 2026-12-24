import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { auditedBoard } from "../audit/board";
import { appendCostTo } from "../cost/ledger";
import type { Board } from "../fleet/board";
import { runJob, type Runner } from "../sandbox/runner";
import type { Job } from "../sandbox/policy";
import type { TenantStore } from "../store/store";
import { buildPrompt, parseUsage, type Adapter } from "./harness";
import { isTransientFailure } from "./transient";

export type WorkDeps = {
  board: Board; tenant: TenantStore; runner: Runner; adapter: Adapter;
  /** Extra environment for the tool, such as the git email to commit as. */
  env?: Record<string, string>;
  /** Called after a task is green, with the files it was allowed to change: the place to commit them, so the next task starts from a clean tree. */
  afterGreen?: (paths: string[], taskId: string) => Promise<void>;
  worker: string; slice: string; target: "typescript" | "kotlin";
  /** Runs the slice's gates in the task's worktree. */
  gates(): Promise<{ green: number; total: number }>;
  now(): Date;
  image: string; workdir: string; readOnlyMounts?: string[]; allowedHosts: string[]; proxyUrl: string;
  untrusted: { source: string; text: string }[];
  leaseMs?: number;
};
export type WorkResult = { taskId: string; /** "paused": the connection dropped or the service was busy; nothing was judged and the task was given back. */ result: "green" | "red" | "rejected" | "paused"; /** Why, when the checks themselves could not run. */ message?: string };

/**
 * One turn of a worker with any AI tool: take the next task from the board, run the tool in the sandbox, accept the result only
 * if it changed nothing but its own files and every gate is green, then finish or give the task back. Every run is audited and costed.
 */
export async function workOnce(d: WorkDeps): Promise<WorkResult | null> {
  const board = auditedBoard(d.board, d.tenant, d.worker);
  const a = await board.next({ worker: d.worker, leaseMs: d.leaseMs ?? 30 * 60_000, now: d.now() });
  if (!a) return null;
  const task = { id: a.taskId, brief: a.brief ?? "", paths: a.paths, untrusted: d.untrusted };
  const prompt = buildPrompt(task);
  for (const [name, text] of Object.entries(d.adapter.files(prompt))) {
    mkdirSync(d.workdir, { recursive: true });
    writeFileSync(path.join(d.workdir, name), text);
  }
  const job: Job = {
    image: d.image, command: d.adapter.command(prompt, task), workdir: d.workdir, readOnlyMounts: d.readOnlyMounts ?? [],
    env: { ...(d.env ?? {}), TASK_ID: a.taskId }, allowedPaths: a.paths, allowedHosts: d.allowedHosts, proxyUrl: d.proxyUrl, memoryMb: 1536, timeoutSec: 1800,
  };
  const started = d.now();
  const report = await runJob(d.runner, job, { tenant: d.tenant, actor: d.worker, untrusted: d.untrusted, now: started.getTime() });
  let result: WorkResult["result"] = "rejected";
  let g = { green: 0, total: 0 };
  let message: string | undefined;
  const paused = !report.accepted && isTransientFailure(report.stdout, report.exitCode);
  if (paused) { result = "paused"; message = "The connection to the AI service dropped or it was busy. Nothing was judged; the task was given back and will be tried again."; }
  else if (report.accepted) {
    try { g = await d.gates(); result = g.green === g.total && g.total > 0 ? "green" : "red"; }
    catch (e) { result = "red"; message = (e as Error).message.split("\n").slice(0, 3).join(" ").slice(0, 400); }
  }
  if (result === "green") { await board.complete({ taskId: a.taskId, worker: d.worker }); await d.afterGreen?.(a.paths, a.taskId); }
  else await board.release({ claimId: a.claimId, worker: d.worker });
  const usage = parseUsage(d.adapter.name, report.stdout);
  await appendCostTo(d.tenant, {
    task: a.taskId, slice: d.slice, target: d.target, kind: "screen", worker: d.worker, harness: d.adapter.name,
    startedAt: started.toISOString(), durationMs: Math.max(0, d.now().getTime() - started.getTime()), attempts: 1,
    tokens: usage?.tokens ?? 0, tokensKnown: usage !== null, toolUses: usage?.turns ?? 0,
    result: result === "green" ? "green" : "failed", specsGreen: g.green, humanEdits: 0,
    ...(paused ? { notes: `network connection dropped or service busy; not counted as a failed try` } : message ? { notes: `the checks could not run: ${message}` } : usage?.costUsd !== undefined ? { notes: `reported cost $${usage.costUsd}` } : usage ? {} : { notes: "usage not reported by this tool" }),
  });
  return { taskId: a.taskId, result, ...(message ? { message } : {}) };
}
