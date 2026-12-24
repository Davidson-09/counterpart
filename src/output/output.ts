import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readBuildState } from "../build/build";

/**
 * Where the finished mobile app source code goes: the MAIN CHECKOUT, a git repository in a folder the person chose. The agents work in
 * their own workspaces; when a slice is green its code is merged into the main checkout with git. A merge that cannot be done is
 * never forced: the main checkout is left exactly as it was, the agents' work is kept on its own branch, and it is announced loudly.
 */
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The default: a subfolder of the folder the session runs in, named after the web app. */
export function suggestOutput(sessionDir: string, appName: string): string {
  const name = appName.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "") || "app";
  return path.join(sessionDir, `${name}-mobile`);
}

const outputFile = (home: string) => path.join(path.resolve(home), "output.json");
export function saveOutput(home: string, dir: string): void {
  mkdirSync(path.resolve(home), { recursive: true });
  const t = outputFile(home) + ".tmp"; writeFileSync(t, JSON.stringify({ dir: path.resolve(dir) }, null, 2) + "\n"); renameSync(t, outputFile(home));
}
export function readOutput(home: string): string | null {
  try { const d = (JSON.parse(readFileSync(outputFile(home), "utf8")) as { dir?: unknown }).dir; return typeof d === "string" && d ? d : null; } catch { return null; }
}

type G = { code: number; out: string; err: string };
const IDENT = ["-c", "user.name=Counterpart", "-c", "user.email=counterpart@localhost"];
function git(cwd: string, args: string[]): G {
  try { return { code: 0, out: execFileSync("git", [...IDENT, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(), err: "" }; }
  catch (e) { const x = e as { status?: number; stdout?: string; stderr?: string }; return { code: x.status ?? 1, out: (x.stdout ?? "").trim(), err: (x.stderr ?? "").trim() }; }
}
const firstLine = (t: string) => t.split("\n").find((l) => l.trim()) ?? "";

/** Makes sure the folder is a git repository with at least one commit, so there is always something to merge into. */
export function ensureMainCheckout(dir: string): { dir: string; created: boolean; branch: string } {
  const d = path.resolve(dir);
  const exists = existsSync(d), isRepo = exists && existsSync(path.join(d, ".git"));
  if (exists && !isRepo && readdirSync(d).length > 0)
    throw new Error(`${d} is not empty and is not a git repository, so it cannot be the main checkout. Choose an empty or new folder, or an existing git repository.`);
  mkdirSync(d, { recursive: true });
  if (!isRepo) {
    const i = git(d, ["init", "-q"]); if (i.code !== 0) throw new Error(`Could not make ${d} a git repository: ${firstLine(i.err)}`);
    git(d, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  }
  if (git(d, ["rev-parse", "--verify", "-q", "HEAD"]).code !== 0) {
    const c = git(d, ["commit", "--allow-empty", "-q", "--no-verify", "-m", "Start of the app (Counterpart main checkout)"]);
    if (c.code !== 0) throw new Error(`Could not make the first commit in ${d}: ${firstLine(c.err)}`);
  }
  return { dir: d, created: !isRepo, branch: git(d, ["symbolic-ref", "--short", "-q", "HEAD"]).out };
}

export type MergeResult =
  | { state: "merged"; slice: string; commit: string }
  | { state: "unchanged"; slice: string }
  | { state: "conflict"; slice: string; files: string[]; branch: string; command: string }
  | { state: "blocked"; slice: string; reason: string };

const SKIP = /(^|[\\/])(node_modules|\.git)([\\/]|$)/;
const posix = (p: string) => p.split(path.sep).join("/");
function listFiles(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = path.join(dir, e.name), rel = path.relative(base, f);
    if (SKIP.test(rel)) return [];
    return e.isDirectory() ? listFiles(f, base) : [posix(rel)];
  });
}

/**
 * Where a built slice's files go in the app (the main checkout is an app, not a pile of slice folders):
 *   src/**                  the phone screens (from the slice's checkpoints), next to the shell and the other slices' screens
 *   server/<slice>/         the source of the server routes the phone talks to (adapters, session, bindings, contract)
 *   specs/<slice>/          the approved specs the screens were judged against
 *   server/<slice>/files.json   which src/ files this slice wrote, so a rebuild can take away the ones it no longer has
 */
export function placeSlice(wt: string, slice: string, src: string): void {
  try { for (const f of (JSON.parse(readFileSync(path.join(wt, "server", slice, "files.json"), "utf8")) as { files: string[] }).files) rmSync(path.join(wt, f), { force: true }); } catch { /* the first time */ }
  rmSync(path.join(wt, "server", slice), { recursive: true, force: true });
  rmSync(path.join(wt, "specs", slice), { recursive: true, force: true });
  mkdirSync(path.join(wt, "server", slice), { recursive: true });
  for (const f of ["_adapters.ts", "_session.ts", "bindings.json", "contract.openapi.json", "slice.json"]) if (existsSync(path.join(src, f))) cpSync(path.join(src, f), path.join(wt, "server", slice, f));
  if (existsSync(path.join(src, "specs"))) cpSync(path.join(src, "specs"), path.join(wt, "specs", slice), { recursive: true });
  const written: string[] = [];
  const cp = path.join(src, "checkpoints");
  for (const d of existsSync(cp) ? readdirSync(cp, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []) {
    const from = path.join(cp, d, "src");
    if (!existsSync(from)) continue;
    for (const rel of listFiles(from)) {
      if (rel === "screens/index.ts") continue; // the registry is generated for the whole app
      mkdirSync(path.dirname(path.join(wt, "src", rel)), { recursive: true });
      cpSync(path.join(from, rel), path.join(wt, "src", rel));
      written.push(`src/${rel}`);
    }
  }
  writeFileSync(path.join(wt, "server", slice, "files.json"), JSON.stringify({ files: written.sort() }, null, 2) + "\n");
}

/**
 * Merges something the factory made into the main checkout. It is committed on its own branch (counterpart/<label>, made inside the
 * main checkout's repository) and that branch is merged with git, so the person's own edits are kept and real conflicts show up.
 * `populate` writes the new version of the factory's files into a clean checkout of that branch.
 */
export function mergeBranchIntoMain(o: { main: string; label: string; populate: (wt: string) => void }): MergeResult {
  const { main } = o, slice = o.label, branch = `counterpart/${slice}`;
  const blocked = (reason: string): MergeResult => ({ state: "blocked", slice, reason });
  if (git(main, ["symbolic-ref", "--short", "-q", "HEAD"]).code !== 0) return blocked("The main checkout is not on a branch (HEAD is detached). Check out a branch there first, then merge again.");
  if (git(main, ["status", "--porcelain", "--untracked-files=no"]).out) return blocked("The main checkout has uncommitted changes. Commit or stash them there, then merge again. Nothing was merged.");
  const tmp = mkdtempSync(path.join(os.tmpdir(), "cpm-")), wt = path.join(tmp, "w");
  try {
    const have = git(main, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).code === 0;
    const add = git(main, have ? ["worktree", "add", "-q", wt, branch] : ["worktree", "add", "-q", "-b", branch, wt, "HEAD"]);
    if (add.code !== 0) return blocked(`Could not prepare the branch ${branch}: ${firstLine(add.err)}`);
    o.populate(wt);
    git(wt, ["add", "-A"]);
    if (git(wt, ["diff", "--cached", "--quiet"]).code !== 0) {
      const c = git(wt, ["commit", "-q", "--no-verify", "-m", `${slice}: built by the factory`]);
      if (c.code !== 0) return blocked(`Could not commit ${slice}: ${firstLine(c.err)}`);
    }
  } finally {
    git(main, ["worktree", "remove", "--force", wt]); rmSync(tmp, { recursive: true, force: true }); git(main, ["worktree", "prune"]);
  }
  if (git(main, ["merge-base", "--is-ancestor", branch, "HEAD"]).code === 0) return { state: "unchanged", slice };
  const m = git(main, ["merge", "--no-edit", "-m", `Merge ${slice} from the factory`, branch]);
  if (m.code === 0) return { state: "merged", slice, commit: git(main, ["rev-parse", "HEAD"]).out };
  const files = git(main, ["diff", "--name-only", "--diff-filter=U"]).out.split("\n").filter(Boolean);
  git(main, ["merge", "--abort"]); // never leave the main checkout half-merged
  if (files.length) return { state: "conflict", slice, files, branch, command: `git merge ${branch}` };
  return blocked(`Git could not merge ${branch}: ${firstLine(m.err) || firstLine(m.out)}`);
}

/** Merges one finished slice into the main checkout (see placeSlice for where its files go). */
export const mergeSliceIntoMain = (o: { main: string; slice: string; src: string }): MergeResult =>
  mergeBranchIntoMain({ main: o.main, label: o.slice, populate: (wt) => placeSlice(wt, o.slice, o.src) });

/** The loud message for a merge that did not happen; empty for a merge that did. */
export function mergeBanner(r: MergeResult, mainDir: string): string {
  const bar = "=".repeat(64);
  if (r.state === "conflict") return [bar, `  MERGE CONFLICT: slice "${r.slice}" could NOT be merged into the main checkout`, bar,
    `  Main checkout: ${mainDir}`, "  Files that conflict:", ...r.files.map((f) => `    - ${f}`), "",
    "  The main checkout was left untouched.", `  The agents' finished work is safe on the branch ${r.branch} in that folder.`,
    `  To finish it by hand:  cd ${mainDir} && ${r.command}   (fix the markers, git add, git commit)`, bar].join("\n");
  if (r.state === "blocked") return [bar, `  MERGE BLOCKED: slice "${r.slice}" was NOT merged into the main checkout`, bar,
    `  Main checkout: ${mainDir}`, `  ${r.reason}`, bar].join("\n");
  return "";
}

export type ExportResult = { out: string; created: boolean; slices: MergeResult[]; skipped: { slice: string; reason: string }[] };

/** Every slice that finished green: where its generated code is, and which slices were left out and why. */
export function greenSlices(homeDir: string): { green: { slice: string; project: string; src: string }[]; skipped: { slice: string; reason: string }[] } {
  const home = path.resolve(homeDir), buildDir = path.join(home, "build");
  const names = existsSync(buildDir) ? readdirSync(buildDir).filter((s) => SAFE.test(s)).sort() : [];
  const green: { slice: string; project: string; src: string }[] = [], skipped: { slice: string; reason: string }[] = [];
  for (const slice of names) {
    const st = readBuildState(home, slice);
    if (!st) continue;
    if (st.state !== "green") { skipped.push({ slice, reason: st.state }); continue; }
    const src = path.join(st.worktree, "generated", st.project, slice);
    if (!existsSync(src)) { skipped.push({ slice, reason: "its generated code is missing from the workspace" }); continue; }
    green.push({ slice, project: st.project, src });
  }
  return { green, skipped };
}

/** Merges every slice that finished green into the main checkout at `out`, creating the checkout first if it is new. */
export function exportApp(o: { home: string; out: string }): ExportResult {
  const home = path.resolve(o.home), out = path.resolve(o.out);
  const { green, skipped } = greenSlices(home);
  if (!green.length) throw new Error("No slice has finished green yet, so there is nothing to merge. Build one first.");
  const main = ensureMainCheckout(out);
  saveOutput(home, out);
  return { out, created: main.created, slices: green.map((g) => mergeSliceIntoMain({ main: out, slice: g.slice, src: g.src })), skipped };
}
