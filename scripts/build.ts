// Usage: tsx scripts/build.ts <project home> <slice> (--harness <name> | --agent <id> | --command "<template>") [--root <factory folder>] [--fresh]
// Builds one slice of the mobile app from its APPROVED specs: makes the agent a git worktree, then runs each task wave through
// scripts/work.ts, which accepts a result only when every gate is green. Watch it with scripts/build-status.ts <home> [slice].
import path from "node:path";
import { execFile } from "node:child_process";
import { ownFlag, planBuild, prepareWorktree, recordMerge, runBuild } from "../src/build/build";
import { assembleIntoMain } from "../src/assemble/run";
import { ensureMainCheckout, mergeBanner, mergeSliceIntoMain, readOutput } from "../src/output/output";
import { spawnGroup } from "../src/convert/spawn";
import { commandGates } from "../src/harness/gates-cmd";
import { committedTasks, waveIsDone } from "../src/harness/resume";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--") && args[i - 1] !== "--fresh"));
const [home, slice] = positional;
if (!home || !slice || !(flag("--harness") || flag("--agent") || flag("--command"))) {
  console.error('usage: tsx scripts/build.ts <project home> <slice> (--harness <name> | --agent <id> | --command "<template>") [--root <factory folder>] [--fresh]'); process.exit(2);
}
const root = path.resolve(flag("--root") ?? path.join(import.meta.dirname, ".."));

let plan: ReturnType<typeof planBuild>;
try { plan = planBuild(home, slice); } catch (e) { console.error((e as Error).message); process.exit(2); }
const run = (f: string, a: string[]) => new Promise<{ code: number; stderr: string; stdout: string }>((res) => execFile(f, a, { encoding: "utf8" }, (err, stdout, stderr) => res({ code: err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0, stderr, stdout })));
// There is always a main checkout: the folder the user chose for the app source code. The agents work in their own workspace and the
// finished slice is merged into it. Checked now, before any tokens are spent.
const mainDir = readOutput(home);
if (!mainDir) { console.error(`There is no main checkout yet. Ask the user where they want the app source code (default: a subfolder of the folder the session runs in), then run:\n  npx tsx scripts/export.ts choose ${path.resolve(home)} --out <folder>`); process.exit(2); }
try { ensureMainCheckout(mainDir); } catch (e) { console.error((e as Error).message); process.exit(2); }
let wt: Awaited<ReturnType<typeof prepareWorktree>>;
try { wt = await prepareWorktree({ plan, root, home, run }); } catch (e) { console.error((e as Error).message); process.exit(2); }
console.log(`Building ${plan.project}/${plan.slice} against ${plan.approved.length} approved spec${plan.approved.length === 1 ? "" : "s"} (${plan.approved.join(", ")}).`);
console.log(`Workspace: ${wt.worktree}${wt.created ? " (new)" : " (reused)"}   Waves: ${plan.waves.length}   Agent: ${flag("--command") ?? flag("--agent") ?? flag("--harness")}`);
if (wt.warning) console.log(`WARNING: ${wt.warning}`);
console.log(`Main checkout (where finished slices are merged): ${mainDir}`);
console.log(`Watch:  npx tsx scripts/build-status.ts ${path.resolve(home)} ${plan.slice}`);

let stopped = false, child: { kill(): void } | null = null;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopped = true; child?.kill(); });
const s = await runBuild({
  plan, worktree: wt.worktree, home, agent: { ...(flag("--harness") ? { harness: flag("--harness")! } : {}), ...(flag("--agent") ? { agent: flag("--agent")! } : {}), ...(flag("--command") ? { command: flag("--command")! } : {}) },
  spawn: (a, log, cwd) => { const c = spawnGroup("npx", ["tsx", "scripts/work.ts", ...a], { cwd, logFile: log }); child = c; return c; },
  ...(plan.gatesCmd ? { score: commandGates(`${plan.gatesCmd}${ownFlag(plan)}`, wt.worktree) } : {}),
  shouldStop: () => stopped,
  // Pick up where an earlier run stopped (same approved specs only): finished waves are skipped, finished tasks are not redone. --fresh starts over.
  fresh: args.includes("--fresh"),
  isWaveDone: (i) => { try { return waveIsDone(JSON.parse(readFileSync(plan.waves[i]!, "utf8")), committedTasks(wt.worktree)); } catch { return false; } },
});
if (s.skippedWaves?.length) console.log(`Skipped wave${s.skippedWaves.length === 1 ? "" : "s"} ${s.skippedWaves.join(", ")}: already done in this workspace (pass --fresh to redo them).`);
console.log(`\n${s.state.toUpperCase()}${s.message ? `: ${s.message}` : ""}`);
if (s.state === "green") console.log(`NEXT: the slice is built and every approved spec of its own screens is green${s.result?.later?.length ? `. ${s.result.later.length} approved spec(s) need another slice's screen and are NOT checked yet: ${s.result.later.join(", ")}. Say so plainly; they wait for the combined check` : ""}. The code is in ${path.join(wt.worktree, "generated", plan.project, plan.slice)} on its own git branch (git -C ${wt.worktree} branch --show-current). Tell the user, show them the result, and ask before copying it anywhere.`);
else if (s.state === "needs-attention") console.log(`NEXT: read the red specs above and the log (${s.log}) with the user. Either the agent can try again (run this command again; it reuses the workspace), or a spec needs changing (scripts/review-page.ts, then Change).`);
else if (s.state === "failed") console.log(`NEXT: read the end of ${s.log} and tell the user what stopped it. Do not retry in a loop.`);
// The slice is done: merge it into the main checkout. Anything that stops the merge is announced loudly and never forced.
let merge: ReturnType<typeof mergeSliceIntoMain> | null = null;
let appMerge: ReturnType<typeof mergeSliceIntoMain> | null = null;
const loud = (m: Parameters<typeof mergeBanner>[0]) => { const red = process.stderr.isTTY ? (t: string) => `\x1b[1;31m${t}\x1b[0m` : (t: string) => t; console.error("\n" + red(mergeBanner(m, mainDir)) + "\n"); };
if (s.state === "green") {
  merge = mergeSliceIntoMain({ main: mainDir, slice: plan.slice, src: path.join(wt.worktree, "generated", plan.project, plan.slice) });
  recordMerge(home, plan.slice, merge);
  if (merge.state === "merged") console.log(`MERGED into the main checkout (${mainDir}): ${plan.slice}`);
  else if (merge.state === "unchanged") console.log(`The main checkout already has exactly this version of ${plan.slice}.`);
  else loud(merge);
  // Keep the main checkout a complete app that runs: the phone view, the router, the API client and the server routes for every green slice.
  if (merge.state === "merged" || merge.state === "unchanged") {
    try {
      const r = assembleIntoMain({ home, main: mainDir });
      appMerge = r.merge;
      if (r.merge.state === "merged") console.log(`MERGED the app into the main checkout: ${r.name} now has ${r.slices.join(", ")}. See its README.md to run it.`);
      else if (r.merge.state === "unchanged") console.log("The app in the main checkout is already up to date.");
      else loud(r.merge);
    } catch (e) { console.error(`The slice is merged, but the app could not be assembled: ${(e as Error).message}`); }
  }
}
const stuck = (m: typeof merge) => m !== null && (m.state === "conflict" || m.state === "blocked");
process.exit(stuck(merge) || stuck(appMerge) ? 4 : s.state === "green" ? 0 : s.state === "stopped" ? 3 : 1);
