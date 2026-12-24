// Usage: tsx scripts/work.ts <slice> --tasks <tasks.json> --harness claude-code|gemini|codex|aider|stub
//          | --command "my-agent --task {promptFile}"
//        [--sandbox local|docker] --worktree <dir> [--tenant <name>] [--once] [--monitor [port]] [--alert-tokens N] [--max-attempts N] [--keep-monitor] [--resume] [--home <dir>] [--gates-cmd "<command that prints N of M specs green>"] [--agent <id>] [--connector <id>]  (both from the portal Setup page; the connector can set the git email the agent commits as)
// Takes tasks from a task file (written by `counterpart run`), has the chosen AI tool do each one, and accepts a result only if
// it changed nothing but the task's own files and every gate is green. Audit log and cost go to <home>/audit and costs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { openBoard } from "../src/fleet/board";
import { commandGates } from "../src/harness/gates-cmd";
import { gitIdentityEnv, loadConfig, resolveAgent } from "../src/config/config";
import { genericAdapter, getAdapter } from "../src/harness/harness";
import { workOnce } from "../src/harness/worker";
import { MAX_PAUSES, pauseSeconds, waitForConnection } from "../src/harness/transient";
import { committedTasks, pendingTasks } from "../src/harness/resume";
import { dockerRunner, localRunner } from "../src/sandbox/runner";
import { PROXY_URL, startSandboxNetwork } from "../src/sandbox/network";
import { runSlice } from "../src/slice";
import { fileStore } from "../src/store/file";
import { registerRun, unregisterRun } from "../src/monitor/runs";
import { randomBytes } from "node:crypto";
import { readAudit, verifyAudit } from "../src/audit/audit";
import { readCostsFrom, costReport } from "../src/cost/ledger";
import { startMonitor } from "../src/monitor/monitor";
import { auditedBoard } from "../src/audit/board";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const slice = args[0];
const tasksFile = flag("--tasks");
if (!slice || !tasksFile) { console.error('usage: tsx scripts/work.ts <slice> --tasks <file> (--harness <name> | --command "<template>") [--sandbox local|docker]'); process.exit(2); }

// --agent <id> takes everything from the saved agent setup in <home>/config.json; other flags still win if given.
const chosen = flag("--agent") ? resolveAgent(loadConfig(path.resolve(flag("--home") ?? ".counterpart")), flag("--agent")!) : null;
const cfgAll = flag("--agent") || flag("--connector") ? loadConfig(path.resolve(flag("--home") ?? ".counterpart")) : null;
const connId = flag("--connector") ?? cfgAll?.defaults.connector;
const connector = connId && cfgAll ? cfgAll.connectors.find((c) => c.id === connId) : undefined;
if (flag("--connector") && !connector) { console.error(`No connector called ${connId} in the configuration.`); process.exit(2); }
const identityEnv = gitIdentityEnv(connector?.gitEmail);
const baseAdapter = flag("--command") ? genericAdapter(flag("--command")!) : chosen && !flag("--harness") ? chosen.adapter : getAdapter(flag("--harness") ?? "stub");
const adapter = chosen?.extraArgs.length ? { ...baseAdapter, command: (p: string, t: Parameters<typeof baseAdapter.command>[1]) => [...baseAdapter.command(p, t), ...chosen.extraArgs] } : baseAdapter;
const sandbox = flag("--sandbox") ?? chosen?.sandbox ?? "local";
if (!flag("--worktree")) { console.error("--worktree <dir> is required: give the tool its own git worktree, never the main checkout."); process.exit(2); }
const workdir = path.resolve(flag("--worktree")!);
const tenantName = flag("--tenant") ?? "default";
const home = path.resolve(flag("--home") ?? ".counterpart");
const store = fileStore(path.join(home, "store")).tenant(tenantName);
const runId = `run-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}-${randomBytes(2).toString("hex")}`;
const monitorPort = args.includes("--monitor") ? Number(flag("--monitor") ?? 8787) : null;
const board = await openBoard({ db: new PGlite(), tenant: tenantName });
const allTasks = JSON.parse(readFileSync(tasksFile, "utf8")) as { id: string }[];
// --resume: tasks this workspace already finished (committed "<id>: green") are not done again.
const todo = args.includes("--resume") ? pendingTasks(allTasks, committedTasks(path.resolve(flag("--worktree") ?? "."))) : allTasks;
if (todo.length < allTasks.length) console.log(`resuming: ${allTasks.length - todo.length} of ${allTasks.length} task(s) already done in this workspace, skipped`);
for (const t of todo) await board.enqueue(t as Parameters<typeof board.enqueue>[0]);

const monitor = monitorPort !== null ? await startMonitor({ board, tenant: store, port: monitorPort, since: Date.now(), limits: { maxClaimMinutes: 30, alertTokens: Number(flag("--alert-tokens") ?? flag("--max-tokens") ?? 2_000_000) } }) : null;
if (monitor) {
  registerRun(home, { id: runId, url: monitor.url, slice, harness: adapter.name, startedAt: new Date().toISOString(), pid: process.pid, tenant: tenantName });
  console.log(`Watch it live: ${monitor.url}  (Stop button on the page; Ctrl+C also stops). `);
}
if (!adapter.verified) console.warn(`note: the ${adapter.name} command line has not been checked against that tool's own help on this machine.`);
const net = sandbox === "docker" ? startSandboxNetwork(["api.anthropic.com"]) : null;
const gitChanged = async (j: { workdir: string }) => execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: j.workdir, encoding: "utf8" }).split("\n").filter(Boolean).map((l) => l.slice(3));
const runner = sandbox === "docker" ? dockerRunner({ changedFiles: gitChanged, blockedHosts: () => net!.blockedHosts() }) : localRunner();
const failures = new Map<string, number>();
let pauses = 0;
const maxAttempts = Number(flag("--max-attempts") ?? chosen?.maxAttempts ?? 2);
try {
  for (;;) {
    if (monitor?.stopRequested()) { console.log("stop requested from the page; no new task taken"); break; }
    const r = await workOnce({
      board, tenant: store, runner, adapter, env: identityEnv, worker: `${adapter.name}-1`, slice, target: "typescript",
      gates: flag("--gates-cmd") ? commandGates(flag("--gates-cmd")!, workdir) : async () => { const { report } = await runSlice(slice); return { green: report.specs.filter((s) => s.green).length, total: report.specs.length }; },
      // A green task is committed in the worktree, so the next task starts from a clean tree and only its own changes count.
      afterGreen: async (paths, taskId) => {
        const git = (a: string[]) => execFileSync("git", ["-c", "user.name=Counterpart", "-c", `user.email=${identityEnv.GIT_AUTHOR_EMAIL ?? "counterpart@localhost"}`, ...a], { cwd: workdir, stdio: "ignore" });
        try { git(["add", "--", ...paths]); git(["commit", "-q", "-m", `${taskId}: green`]); } catch { console.warn(`could not commit ${taskId} in the worktree`); }
      },
      now: () => new Date(), image: "node:22-alpine", workdir, allowedHosts: ["api.anthropic.com"], proxyUrl: PROXY_URL, untrusted: [],
    });
    if (!r) break;
    if (r.result === "paused") {
      // The connection dropped or the service was busy: nothing was judged, so this is not a failed try. Wait and take the task again.
      pauses++;
      if (pauses > MAX_PAUSES) { console.log(`The connection dropped ${pauses - 1} times in a row; stopping. Run the same command again when the network is back: finished tasks are kept.`); process.exitCode = 1; break; }
      console.log(`${r.taskId}: paused (connection dropped or service busy). Waiting ${pauseSeconds(pauses)}s, then trying again (pause ${pauses} of ${MAX_PAUSES}); this is not counted as a failed try.`);
      if (await waitForConnection(pauses, (ms) => new Promise((res) => setTimeout(res, ms)), () => monitor?.stopRequested() ?? false) === "stopped") { console.log("stop requested while waiting"); break; }
      continue;
    }
    pauses = 0;
    console.log(`${r.taskId}: ${r.result}${r.message ? ` (the checks could not run: ${r.message})` : ""}`);
    if (r.result !== "green") {
      const n = (failures.get(r.taskId) ?? 0) + 1;
      failures.set(r.taskId, n);
      if (n >= maxAttempts) { console.log(`${r.taskId} failed ${n} times; stopping so it does not loop. Look at the audit log and the task.`); process.exitCode = 1; break; }
    }
    if (args.includes("--once")) break;
  }
} finally { net?.stop(); if (monitor && args.includes("--keep-monitor")) console.log(`monitor stays up at ${monitor.url}; Ctrl+C to quit`); else { if (monitor) unregisterRun(home, runId); await monitor?.close(); } }
console.log(`audit: ${JSON.stringify(await verifyAudit(store))}, ${(await readAudit(store)).length} entries`);
const rep = costReport(await readCostsFrom(store));
for (const x of rep.rows) console.log(`${x.slice} ${x.kind}: ${x.runs} run(s), ${x.green} green, tokens ${x.tokensPerGreen ?? "not reported"}`);
await board.close();
