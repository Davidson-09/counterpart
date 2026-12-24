import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Child } from "../convert/spawn";
import type { MergeResult } from "../output/output";

/**
 * Builds one slice of the mobile app from its approved specs: makes the agent its own git worktree, puts only the approved specs where
 * the checks look, then runs the slice's task waves through scripts/work.ts (which accepts a result only when every gate is green).
 * Progress is written to <home>/build/<slice>/state.json so a person or an AI tool can watch it.
 */
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export type BuildPlan = { home: string; slice: string; project: string; dir: string; waves: string[]; gatesCmd?: string; approved: string[]; /** Changes when an approved spec changes: work done against other specs is not reused. */ fingerprint: string; /** The slice's own screens, from the screen tasks' paths. */ screens: string[] };
export type AgentChoice = { harness?: string; agent?: string; command?: string };
export type BuildState = {
  slice: string; project: string; state: "running" | "green" | "needs-attention" | "failed" | "stopped";
  /** What happened when the green slice was merged into the main checkout. */ merge?: MergeResult;
  wave: number; waves: number; fingerprint?: string; /** Waves (counted from 1) that a rerun skipped because they were already done. */ skippedWaves?: number[]; startedAt: string; finishedAt?: string; message?: string; worktree: string; log: string; result?: { green: number; total: number; /** Specs left for the combined check because they need another slice's screen. */ later?: string[] };
};

/** " --screens a,b" when the slice has screens of its own, else nothing. */
export const ownFlag = (plan: BuildPlan) => (plan.screens.length ? ` --screens ${plan.screens.join(",")}` : "");

export function planBuild(home: string, slice: string): BuildPlan {
  if (!SAFE.test(slice)) throw new Error("That is not a slice name.");
  const dir = path.join(path.resolve(home), "slices", slice);
  const waves = existsSync(dir) ? readdirSync(dir).filter((f) => /^tasks-wave\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(10)) - parseInt(b.slice(10))).map((f) => path.join(dir, f)) : [];
  if (!waves.length) throw new Error(`There is no plan for ${slice} yet (no tasks-wave files). Run scripts/derive.ts first.`);
  const specs = path.join(dir, "specs");
  const approved = existsSync(specs) ? readdirSync(specs).filter((f) => f.endsWith(".spec.json")).map((f) => f.slice(0, -".spec.json".length)).sort() : [];
  if (!approved.length) throw new Error(`There are no approved specs for ${slice}, so there is nothing to build it against. Approve some first (scripts/review-page.ts, then scripts/apply-decisions.ts).`);
  let project = "";
  for (const w of waves) {
    try { for (const t of JSON.parse(readFileSync(w, "utf8")) as { paths?: string[] }[]) for (const p of t.paths ?? []) { const m = /^generated\/([^/]+)\//.exec(p); if (m) { project = m[1]!; break; } } } catch { /* a damaged file is reported when it runs */ }
    if (project) break;
  }
  if (!project) throw new Error(`Could not tell which project ${slice}'s tasks belong to (no generated/<project>/ paths in them).`);
  let gatesCmd: string | undefined;
  try { const m = JSON.parse(readFileSync(path.join(dir, "app-backed.json"), "utf8")) as { gatesCmd?: unknown }; if (typeof m.gatesCmd === "string") gatesCmd = m.gatesCmd; } catch { /* an ordinary slice */ }
  const screens: string[] = [];
  for (const w of waves) { try { for (const t of JSON.parse(readFileSync(w, "utf8")) as { paths?: string[] }[]) for (const p of t.paths ?? []) { const m = /\/checkpoints\/([^/]+)\//.exec(p); if (m && !screens.includes(m[1]!)) screens.push(m[1]!); } } catch { /* reported when the wave runs */ } }
  const h = createHash("sha1");
  for (const id of approved) { h.update(id); h.update(readFileSync(path.join(specs, `${id}.spec.json`))); }
  return { home: path.resolve(home), slice, project, dir, waves, ...(gatesCmd ? { gatesCmd } : {}), approved, fingerprint: h.digest("hex"), screens };
}

export type RunTool = (file: string, args: string[]) => Promise<{ code: number; stderr: string; stdout?: string }>;

/** The agent's own checkout of the factory. It has the code but not git-ignored things (installed packages, reference copies), so those are linked in. */
export async function prepareWorktree(o: { plan: BuildPlan; root: string; home: string; run: RunTool }): Promise<{ worktree: string; created: boolean; /** Set when a reused workspace could not be brought up to date. */ warning?: string }> {
  const worktree = path.join(path.resolve(o.home), "worktrees", o.plan.slice);
  let created = false, warning: string | undefined;
  // Installed from npm, the factory is not a git repo (or sits inside the user's own project), so a git worktree of it is not possible:
  // the agent gets its own small repo holding a copy of the factory's code instead.
  const top = (await o.run("git", ["-C", o.root, "rev-parse", "--show-toplevel"])).stdout?.trim();
  const standalone = !top || realpathSync(top) !== realpathSync(o.root);
  const ident = ["-c", "user.name=Counterpart", "-c", "user.email=counterpart@localhost"];
  if (standalone) {
    if (!existsSync(path.join(o.root, "scripts"))) throw new Error(`Could not make a git workspace for the agent: ${o.root} is not a git repo and does not look like the Counterpart folder either (no scripts folder).`);
    const fresh = !existsSync(worktree);
    mkdirSync(worktree, { recursive: true });
    for (const part of ["src", "scripts", "templates", "package.json", "tsconfig.json"]) {
      const from = path.join(o.root, part);
      if (existsSync(from)) { rmSync(path.join(worktree, part), { recursive: true, force: true }); cpSync(from, path.join(worktree, part), { recursive: true }); }
    }
    if (fresh) {
      writeFileSync(path.join(worktree, ".gitignore"), "node_modules\n.work\n");
      const init = await o.run("git", ["-C", worktree, "init", "-q"]);
      if (init.code !== 0) throw new Error(`Could not make a git workspace for the agent in ${worktree}: ${init.stderr.trim().split("\n").pop() || "git init failed"}`);
      created = true;
    }
    await o.run("git", ["-C", worktree, "add", "-A"]);
    await o.run("git", ["-C", worktree, ...ident, "commit", "-q", "--no-verify", "--allow-empty", "-m", fresh ? "Counterpart code" : "Refresh Counterpart code"]);
  } else if (existsSync(worktree)) {
    // A reused workspace is an old checkout: bring in the factory's current code (never overlapping the agent's generated/ files).
    const head = (await o.run("git", ["-C", o.root, "rev-parse", "HEAD"])).stdout?.trim();
    if (head) {
      const m = await o.run("git", ["-C", worktree, "-c", "user.name=Counterpart", "-c", "user.email=counterpart@localhost", "merge", "--no-edit", "-q", head]);
      if (m.code !== 0) { await o.run("git", ["-C", worktree, "merge", "--abort"]); warning = `The reused workspace could not be brought up to the factory's current code (${m.stderr.trim().split("\n").pop() || "merge failed"}). It still has the older code; delete ${worktree} and its branch to start fresh.`; }
    }
  } else {
    mkdirSync(path.dirname(worktree), { recursive: true });
    const r = await o.run("git", ["-C", o.root, "worktree", "add", "-b", `build/${o.plan.project}-${o.plan.slice}-${Date.now().toString(36)}`, worktree]);
    if (r.code !== 0) throw new Error(`Could not make a git worktree for the agent in ${o.root}: ${r.stderr.trim().split("\n").pop() || "git failed"}`);
    created = true;
  }
  if (!created) {
    // Screens an earlier failed run left half written would show up as the next agent's stray edits (and every build starts again at wave 1),
    // so drop the ones that were never accepted. Accepted ones are committed and stay; the contract files stay too.
    await o.run("git", ["-C", worktree, "clean", "-fdq", "--", path.join("generated", o.plan.project, o.plan.slice, "checkpoints")]);
  }
  for (const shared of ["node_modules", ".work"]) {
    const from = path.join(o.root, shared), to = path.join(worktree, shared);
    if (existsSync(from) && !existsSync(to)) { try { symlinkSync(from, to); } catch { /* the run will say what is missing */ } }
  }
  // Only specs a named person approved go where the checks look; a spec no longer approved is removed so it cannot linger.
  const target = path.join(worktree, "generated", o.plan.project, o.plan.slice, "specs");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(path.join(o.plan.dir, "specs"), target, { recursive: true });
  // Commit them, so the agent's baseline already contains the specs: git then sees a clean workspace, and the stray-edit check still
  // catches any later change to a spec (a weakened spec shows up as a modified file) instead of rejecting the factory's own copy.
  const rel = path.join("generated", o.plan.project, o.plan.slice, "specs");
  const add = await o.run("git", ["-C", worktree, "add", "-A", "--", rel]);
  if (add.code !== 0) throw new Error(`Could not record the approved specs in the agent's workspace: ${add.stderr.trim().split("\n").pop() || "git add failed"}`);
  // "nothing to commit" (the same specs as last time) is fine and exits non-zero, so the result is not checked.
  await o.run("git", ["-C", worktree, "-c", "user.name=Counterpart", "-c", "user.email=counterpart@localhost", "commit", "-q", "--no-verify", "-m", `Approved specs for ${o.plan.slice}`, "--", rel]);
  return { worktree, created, ...(warning ? { warning } : {}) };
}

const stateFile = (home: string, slice: string) => path.join(path.resolve(home), "build", slice, "state.json");
export function readBuildState(home: string, slice: string): BuildState | null {
  try { return JSON.parse(readFileSync(stateFile(home, slice), "utf8")) as BuildState; } catch { return null; }
}
function save(home: string, s: BuildState) {
  const f = stateFile(home, s.slice); mkdirSync(path.dirname(f), { recursive: true });
  const t = f + ".tmp"; writeFileSync(t, JSON.stringify(s, null, 2) + "\n"); renameSync(t, f);
}

/** Keeps the result of merging this slice into the main checkout with its build state. */
export function recordMerge(home: string, slice: string, merge: MergeResult): void {
  const s = readBuildState(home, slice);
  if (s) save(home, { ...s, merge });
}

/** The words for scripts/work.ts that pick the agent. */
export function agentFlags(a: AgentChoice): string[] {
  if (a.command) return ["--command", a.command];
  if (a.agent) return ["--agent", a.agent];
  return ["--harness", a.harness ?? "stub"];
}

export async function runBuild(o: {
  plan: BuildPlan; worktree: string; home: string; agent: AgentChoice;
  /** Starts scripts/work.ts (in `cwd`, the worktree) with these arguments. */
  spawn: (args: string[], logFile: string, cwd: string) => Child;
  /** Runs the real-app check once more at the end and says how many specs are green. */
  score?: () => Promise<{ green: number; total: number; later?: string[] }>;
  shouldStop?: () => boolean;
  /** Says whether a wave (index from 0) was already finished by an earlier run of this workspace. Only asked when the earlier run was against the same approved specs. */
  isWaveDone?: (index: number) => boolean | Promise<boolean>;
  /** Start over: skip nothing. */
  fresh?: boolean;
}): Promise<BuildState> {
  const { plan } = o;
  const log = path.join(path.resolve(o.home), "build", plan.slice, "agent.log");
  mkdirSync(path.dirname(log), { recursive: true });
  // A rerun may pick up where the last one stopped, but only if it was judged against these very specs.
  const before = readBuildState(o.home, plan.slice);
  const resuming = !o.fresh && before?.fingerprint === plan.fingerprint && before.worktree === o.worktree;
  const skipped: number[] = [];
  const s: BuildState = { slice: plan.slice, project: plan.project, state: "running", wave: 0, waves: plan.waves.length, fingerprint: plan.fingerprint, startedAt: new Date().toISOString(), worktree: o.worktree, log };
  save(o.home, s);
  let current: Child | null = null;
  const finish = (state: BuildState["state"], message?: string) => { s.state = state; s.finishedAt = new Date().toISOString(); if (message) s.message = message; save(o.home, s); return s; };
  try {
    for (let i = 0; i < plan.waves.length; i++) {
      if (o.shouldStop?.()) return finish("stopped", "Stopped before the next wave started.");
      s.wave = i + 1;
      if (resuming && o.isWaveDone && await o.isWaveDone(i)) { skipped.push(i + 1); s.skippedWaves = [...skipped]; save(o.home, s); continue; }
      save(o.home, s);
      const args = [`${plan.project}/${plan.slice}`, "--tasks", plan.waves[i]!, ...(plan.gatesCmd ? ["--gates-cmd", i === 0 ? `${plan.gatesCmd} --inputs-only` : `${plan.gatesCmd} --built-only${ownFlag(plan)}`] : []), ...agentFlags(o.agent), ...(resuming ? ["--resume"] : []), "--worktree", o.worktree, "--home", path.resolve(o.home), "--sandbox", "local"];
      current = o.spawn(args, log, o.worktree);
      const code = await current.done;
      if (o.shouldStop?.()) { current.kill(); return finish("stopped", `Stopped during wave ${i + 1} of ${plan.waves.length}.`); }
      if (code !== 0) return finish("failed", `Wave ${i + 1} of ${plan.waves.length} stopped with exit code ${code}. See ${log}.`);
    }
    if (o.score) {
      try {
        s.result = await o.score();
        if (s.result.green < s.result.total) return finish("needs-attention", `${s.result.green} of ${s.result.total} specs green after every wave. The red ones are in ${log}.`);
      } catch (e) { return finish("needs-attention", `The waves finished but the final check could not run: ${(e as Error).message}`); }
    }
    return finish("green");
  } catch (e) { return finish("failed", (e as Error).message); }
}
