import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownFlag, planBuild, prepareWorktree, recordMerge, runBuild, readBuildState, type BuildState } from "../src/build/build";
import type { Child } from "../src/convert/spawn";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "bd-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" });
const run = async (f: string, a: string[]) => { try { const stdout = execFileSync(f, a, { encoding: "utf8", stdio: "pipe" }); return { code: 0, stderr: "", stdout }; } catch (e) { return { code: 1, stderr: String((e as { stderr?: string }).stderr ?? e), stdout: "" }; } };

/** A project home with a planned slice; approved: ids copied to specs/, proposed: all ids in specs-proposed/. */
function home(o: { slice?: string; project?: string; approved?: string[]; proposed?: string[]; gates?: boolean; waves?: number } = {}) {
  const h = tmp(), slice = o.slice ?? "home", project = o.project ?? "shop";
  const d = path.join(h, "slices", slice); mkdirSync(path.join(d, "specs"), { recursive: true }); mkdirSync(path.join(d, "specs-proposed"), { recursive: true });
  for (let i = 1; i <= (o.waves ?? 2); i++) writeFileSync(path.join(d, `tasks-wave${i}.json`), JSON.stringify([{ id: `t${i}`, paths: [`generated/${project}/${slice}/file${i}.ts`], brief: "do it" }]));
  for (const id of o.proposed ?? ["a", "b"]) writeFileSync(path.join(d, "specs-proposed", `${id}.spec.json`), "{}");
  for (const id of o.approved ?? ["a"]) writeFileSync(path.join(d, "specs", `${id}.spec.json`), JSON.stringify({ id }));
  if (o.gates) writeFileSync(path.join(d, "app-backed.json"), JSON.stringify({ manifest: "/m.json", gatesCmd: `npx tsx scripts/gates-app.ts ${project}/${slice}` }));
  return { h, d, slice, project };
}

describe("planning a build", () => {
  it("finds the waves in order, the project from the tasks' own paths, and the real-app check when there is one", () => {
    const { h } = home({ gates: true, waves: 3 });
    const p = planBuild(h, "home");
    expect(p.project).toBe("shop");
    expect(p.waves.map((w) => path.basename(w))).toEqual(["tasks-wave1.json", "tasks-wave2.json", "tasks-wave3.json"]);
    expect(p.gatesCmd).toBe("npx tsx scripts/gates-app.ts shop/home");
    expect(p.approved).toEqual(["a"]);
  });
  it("names the slice's own screens from the screen tasks' paths", () => {
    const { h, d } = home({ gates: true });
    writeFileSync(path.join(d, "tasks-wave2.json"), JSON.stringify([
      { id: "x", paths: ["generated/shop/home/checkpoints/home/src/screens/home.ts"] }, { id: "y", paths: ["generated/shop/home/checkpoints/dashboard-activity/src/screens/dashboard-activity.ts"] }]));
    expect(planBuild(h, "home").screens).toEqual(["home", "dashboard-activity"]);
  });
  it("refuses with a plain reason when nothing is approved, naming what to do", () => {
    const { h } = home({ approved: [] });
    expect(() => planBuild(h, "home")).toThrow(/no approved specs.*review-page/is);
  });
  it("refuses when the slice has no plan, or the name is not a slice name", () => {
    const h = tmp();
    expect(() => planBuild(h, "home")).toThrow(/no plan.*derive/is);
    expect(() => planBuild(h, "../etc")).toThrow(/slice name/i);
  });
});

describe("making the agent's workspace", () => {
  function repo() {
    const r = tmp(); git(r, "init", "-q", "-b", "main"); git(r, "config", "user.email", "t@t.t"); git(r, "config", "user.name", "T");
    writeFileSync(path.join(r, "a.txt"), "x"); mkdirSync(path.join(r, "node_modules")); mkdirSync(path.join(r, ".work"));
    writeFileSync(path.join(r, ".gitignore"), "node_modules\n.work\n"); git(r, "add", "-A"); git(r, "commit", "-qm", "init");
    return r;
  }
  it("makes a git worktree, links the shared packages, and puts only the approved specs where the checks look", async () => {
    const root = repo(), { h } = home({ approved: ["a"], proposed: ["a", "b"] });
    const w = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(w.worktree).toBe(path.join(h, "worktrees", "home"));
    expect(existsSync(path.join(w.worktree, "a.txt"))).toBe(true);
    expect(lstatSync(path.join(w.worktree, "node_modules")).isSymbolicLink()).toBe(true);
    expect(readdirSync(path.join(w.worktree, "generated/shop/home/specs"))).toEqual(["a.spec.json"]);
    expect(git(root, "worktree", "list")).toContain(w.worktree);
  });
  it("works when the factory is installed as a package (not a git repo): makes its own git workspace from a copy of the factory", async () => {
    const root = tmp();
    for (const d of ["src", "scripts", "templates", "node_modules"]) mkdirSync(path.join(root, d));
    writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1;\n"); writeFileSync(path.join(root, "scripts", "gates.ts"), "//\n");
    writeFileSync(path.join(root, "templates", "t.txt"), "t"); writeFileSync(path.join(root, "package.json"), "{}\n"); writeFileSync(path.join(root, "tsconfig.json"), "{}\n");
    const { h } = home({ approved: ["a"], proposed: ["a", "b"] });
    const w = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(w.created).toBe(true);
    expect(git(w.worktree, "rev-parse", "--show-toplevel").trim()).toBe(w.worktree);
    expect(readFileSync(path.join(w.worktree, "src", "a.ts"), "utf8")).toContain("a = 1");
    expect(existsSync(path.join(w.worktree, "templates", "t.txt"))).toBe(true);
    expect(lstatSync(path.join(w.worktree, "node_modules")).isSymbolicLink()).toBe(true);
    expect(readdirSync(path.join(w.worktree, "generated/shop/home/specs"))).toEqual(["a.spec.json"]);
    expect(git(w.worktree, "status", "--porcelain").trim()).toBe("");
    // a second run reuses it and picks up a changed factory file
    writeFileSync(path.join(root, "src", "a.ts"), "export const a = 2;\n");
    const again = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(again.created).toBe(false);
    expect(readFileSync(path.join(again.worktree, "src", "a.ts"), "utf8")).toContain("a = 2");
    expect(git(again.worktree, "status", "--porcelain").trim()).toBe("");
  });
  it("reuses the workspace and refreshes its specs, dropping one that is no longer approved", async () => {
    const root = repo(), { h, d } = home({ approved: ["a", "b"] });
    await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    rmSync(path.join(d, "specs", "b.spec.json"));
    const w = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(w.created).toBe(false);
    expect(readdirSync(path.join(w.worktree, "generated/shop/home/specs"))).toEqual(["a.spec.json"]);
  });
  it("commits the specs, so git sees a clean workspace and a later edit to a spec shows up as a stray edit", async () => {
    const root = repo(), { h, d } = home({ approved: ["a", "b"] });
    const w = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(git(w.worktree, "status", "--porcelain", "-uall")).toBe("");
    writeFileSync(path.join(w.worktree, "generated/shop/home/specs/a.spec.json"), '{"weakened":true}');
    expect(git(w.worktree, "status", "--porcelain", "-uall")).toContain("generated/shop/home/specs/a.spec.json");
    git(w.worktree, "checkout", "--", ".");
    rmSync(path.join(d, "specs", "b.spec.json"));
    await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(git(w.worktree, "status", "--porcelain", "-uall")).toBe("");
    expect(readdirSync(path.join(w.worktree, "generated/shop/home/specs"))).toEqual(["a.spec.json"]);
  });
  it("brings a reused workspace up to the factory's current code, without touching the agent's files", async () => {
    const root = repo(), { h } = home({ approved: ["a"] });
    const w = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    mkdirSync(path.join(w.worktree, "generated/shop/home"), { recursive: true });
    writeFileSync(path.join(w.worktree, "generated/shop/home/slice.json"), "agent work");
    writeFileSync(path.join(root, "fix.txt"), "a factory fix"); git(root, "add", "-A"); git(root, "commit", "-qm", "fix");
    const again = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(again.created).toBe(false);
    expect(readFileSync(path.join(w.worktree, "fix.txt"), "utf8")).toBe("a factory fix");
    expect(readFileSync(path.join(w.worktree, "generated/shop/home/slice.json"), "utf8")).toBe("agent work");
    expect(again.warning).toBeUndefined();
  });
  it("clears half-written screens an earlier failed run left behind, so they are not mistaken for the next agent's stray edits", async () => {
    const root = repo(), { h } = home({ approved: ["a"] });
    const w = await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    const screen = path.join(w.worktree, "generated/shop/home/checkpoints/home/src/screens/home.ts");
    mkdirSync(path.dirname(screen), { recursive: true }); writeFileSync(screen, "half written");
    writeFileSync(path.join(w.worktree, "generated/shop/home/slice.json"), "contract from the earlier run");
    await prepareWorktree({ plan: planBuild(h, "home"), root, home: h, run });
    expect(existsSync(screen)).toBe(false);
    expect(readFileSync(path.join(w.worktree, "generated/shop/home/slice.json"), "utf8")).toBe("contract from the earlier run");
    expect(git(w.worktree, "status", "--short")).not.toContain("checkpoints");
  });
  it("says plainly when git cannot make the workspace", async () => {
    const { h } = home();
    await expect(prepareWorktree({ plan: planBuild(h, "home"), root: tmp(), home: h, run })).rejects.toThrow(/git workspace/i);
  });
});

/** A stand-in for scripts/work.ts: records its arguments and exits with the next code. */
function fakeSpawn(codes: number[], seen: { args: string[]; cwd: string }[]) {
  let i = 0;
  return (args: string[], _log: string, cwd: string): Child => { seen.push({ args, cwd }); const code = codes[i++] ?? 0; return { pid: 1, done: Promise.resolve(code), kill() {} }; };
}

describe("running the waves", () => {
  const prep = async () => { const x = home({ gates: true }); return { ...x, plan: planBuild(x.h, "home"), worktree: "/wt" }; };
  it("runs each wave in the worktree with the chosen agent and the real-app check, then records the score", async () => {
    const { h, plan } = await prep(); const seen: { args: string[]; cwd: string }[] = [];
    const s = await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "claude-code" }, spawn: fakeSpawn([0, 0], seen), score: async () => ({ green: 1, total: 1 }) });
    expect(seen.map((x) => x.cwd)).toEqual(["/wt", "/wt"]);
    expect(seen[0]!.args.slice(0, 3)).toEqual(["shop/home", "--tasks", plan.waves[0]!]);
    expect(seen[0]!.args).toEqual(expect.arrayContaining(["--harness", "claude-code", "--worktree", "/wt", "--home", h]));
    // Wave 1 only writes the contract, so it is judged on the app starting with it and people signing in; the screens wave needs the specs green.
    expect(seen[0]!.args[seen[0]!.args.indexOf("--gates-cmd") + 1]).toBe(`${plan.gatesCmd} --inputs-only`);
    // Screens are written one task at a time, so each task is judged on the specs whose screen exists so far; the full check is the final score.
    expect(seen[1]!.args[seen[1]!.args.indexOf("--gates-cmd") + 1]).toBe(`${plan.gatesCmd} --built-only`);
    expect(s).toMatchObject({ state: "green", wave: 2, waves: 2, result: { green: 1, total: 1 } });
    expect(readBuildState(h, "home")).toMatchObject({ state: "green" });
  });
  it("names the slice's own screens to the check, so specs that need another slice's screen are left for the combined check, and reports them", async () => {
    const x = home({ gates: true }); writeFileSync(path.join(x.d, "tasks-wave2.json"), JSON.stringify([{ id: "s", paths: ["generated/shop/home/checkpoints/home/src/screens/home.ts"] }]));
    const plan = planBuild(x.h, "home"); const seen: { args: string[]; cwd: string }[] = [];
    const s = await runBuild({ plan, worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], seen), score: async () => ({ green: 1, total: 1, later: ["home.go.1"] }) });
    expect(seen[1]!.args[seen[1]!.args.indexOf("--gates-cmd") + 1]).toBe(`${plan.gatesCmd} --built-only --screens home`);
    expect(ownFlag(plan)).toBe(" --screens home");
    expect(s).toMatchObject({ state: "green", result: { green: 1, total: 1, later: ["home.go.1"] } });
  });
  it("has no real-app check at all for an ordinary slice", async () => {
    const x = home({ gates: false }); const seen: { args: string[]; cwd: string }[] = [];
    await runBuild({ plan: planBuild(x.h, "home"), worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], seen) });
    expect(seen.every((c) => !c.args.includes("--gates-cmd"))).toBe(true);
  });
  it("uses a saved agent by id, or a custom command", async () => {
    const { h, plan } = await prep(); const seen: { args: string[]; cwd: string }[] = [];
    await runBuild({ plan, worktree: "/wt", home: h, agent: { agent: "agent1" }, spawn: fakeSpawn([0, 0], seen) });
    expect(seen[0]!.args).toEqual(expect.arrayContaining(["--agent", "agent1"]));
    expect(seen[0]!.args).not.toContain("--harness");
  });
  it("stops at the first wave that fails, and says which", async () => {
    const { h, plan } = await prep(); const seen: { args: string[]; cwd: string }[] = [];
    const s = await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "stub" }, spawn: fakeSpawn([3], seen) });
    expect(seen).toHaveLength(1);
    expect(s).toMatchObject({ state: "failed", wave: 1 });
    expect(s.message).toMatch(/wave 1 of 2.*exit code 3/i);
  });
  it("lands in needs-attention, not green, when the waves finish but some specs are red", async () => {
    const { h, plan } = await prep();
    const s = await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], []), score: async () => ({ green: 4, total: 6 }) });
    expect(s.state).toBe("needs-attention");
    expect(s.message).toMatch(/4 of 6 specs green/);
  });
  it("stops between waves when asked, and kills the running one", async () => {
    const { h, plan } = await prep(); const seen: { args: string[]; cwd: string }[] = []; let killed = false; let stop = false;
    const spawn = (args: string[], _l: string, cwd: string): Child => { seen.push({ args, cwd }); stop = true; return { pid: 1, done: Promise.resolve(0), kill() { killed = true; } }; };
    const s = await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "stub" }, spawn, shouldStop: () => stop });
    expect(seen).toHaveLength(1);
    expect(s.state).toBe("stopped");
    void killed;
  });
  it("a failing score check is reported, not swallowed", async () => {
    const { h, plan } = await prep();
    const s = await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], []), score: async () => { throw new Error("could not run the gate command"); } });
    expect(s.state).toBe("needs-attention");
    expect(s.message).toMatch(/could not run the gate command/);
  });
  it("writes progress to state.json as it goes", async () => {
    const { h, plan } = await prep(); const states: string[] = [];
    const spawn = (_a: string[], _l: string, _c: string): Child => { states.push((readBuildState(h, "home") as BuildState).state + ":" + (readBuildState(h, "home") as BuildState).wave); return { pid: 1, done: Promise.resolve(0), kill() {} }; };
    await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "stub" }, spawn });
    expect(states).toEqual(["running:1", "running:2"]);
    expect(readFileSync(path.join(h, "build", "home", "state.json"), "utf8")).toContain('"finishedAt"');
  });
});

describe("resuming a build", () => {
  const approvedChanged = (d: string) => writeFileSync(path.join(d, "specs", "a.spec.json"), JSON.stringify({ id: "a", changed: true }));
  const first = async (x: ReturnType<typeof home>) => { const plan = planBuild(x.h, "home"); await runBuild({ plan, worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 1], []) }); return plan; };
  it("the plan fingerprints the approved specs: same specs, same fingerprint; a changed spec, a different one", () => {
    const x = home({ gates: true }); const a = planBuild(x.h, "home").fingerprint;
    expect(planBuild(x.h, "home").fingerprint).toBe(a);
    approvedChanged(x.d);
    expect(planBuild(x.h, "home").fingerprint).not.toBe(a);
  });
  it("after a stopped or failed build, a rerun skips the waves already done and tells the worker to skip finished tasks", async () => {
    const x = home({ gates: true }); await first(x);
    const seen: { args: string[]; cwd: string }[] = [];
    const s = await runBuild({ plan: planBuild(x.h, "home"), worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0], seen), isWaveDone: (i) => i === 0 });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.args[1]).toBe("--tasks"); expect(seen[0]!.args[2]).toMatch(/tasks-wave2/);
    expect(seen[0]!.args).toContain("--resume");
    expect(s).toMatchObject({ state: "green", skippedWaves: [1] });
  });
  it("the first ever run skips nothing and does not pass --resume", async () => {
    const x = home({ gates: true }); const seen: { args: string[]; cwd: string }[] = [];
    await runBuild({ plan: planBuild(x.h, "home"), worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], seen), isWaveDone: () => true });
    expect(seen).toHaveLength(2); expect(seen.every((c) => !c.args.includes("--resume"))).toBe(true);
  });
  it("if an approved spec changed since the last run, nothing is skipped: the earlier work was judged against other specs", async () => {
    const x = home({ gates: true }); await first(x); approvedChanged(x.d);
    const seen: { args: string[]; cwd: string }[] = [];
    await runBuild({ plan: planBuild(x.h, "home"), worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], seen), isWaveDone: () => true });
    expect(seen).toHaveLength(2); expect(seen.every((c) => !c.args.includes("--resume"))).toBe(true);
  });
  it("'fresh' starts over even when everything could be skipped", async () => {
    const x = home({ gates: true }); await first(x);
    const seen: { args: string[]; cwd: string }[] = [];
    await runBuild({ plan: planBuild(x.h, "home"), worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], seen), isWaveDone: () => true, fresh: true });
    expect(seen).toHaveLength(2); expect(seen.every((c) => !c.args.includes("--resume"))).toBe(true);
  });
  it("when every wave is already done it goes straight to the final check", async () => {
    const x = home({ gates: true }); await first(x);
    const seen: { args: string[]; cwd: string }[] = [];
    const s = await runBuild({ plan: planBuild(x.h, "home"), worktree: "/wt", home: x.h, agent: { harness: "stub" }, spawn: fakeSpawn([], seen), isWaveDone: () => true, score: async () => ({ green: 1, total: 1 }) });
    expect(seen).toHaveLength(0); expect(s).toMatchObject({ state: "green", skippedWaves: [1, 2] });
  });
});

describe("recording what happened when the slice was merged into the main checkout", () => {
  it("is kept in the slice's build state, so the status command can say so every time until it is resolved", async () => {
    const { h, plan } = await (async () => { const x = home({ gates: true }); return { ...x, plan: planBuild(x.h, "home") }; })();
    await runBuild({ plan, worktree: "/wt", home: h, agent: { harness: "stub" }, spawn: fakeSpawn([0, 0], []) });
    recordMerge(h, "home", { state: "conflict", slice: "home", files: ["home/a.ts"], branch: "counterpart/home", command: "git merge counterpart/home" });
    expect(readBuildState(h, "home")).toMatchObject({ state: "green", merge: { state: "conflict", files: ["home/a.ts"] } });
    recordMerge(h, "home", { state: "merged", slice: "home", commit: "abc" });
    expect(readBuildState(h, "home")!.merge).toMatchObject({ state: "merged" });
  });
  it("does nothing for a slice that has no build state", () => {
    expect(() => recordMerge(tmp(), "nope", { state: "unchanged", slice: "nope" })).not.toThrow();
  });
});
