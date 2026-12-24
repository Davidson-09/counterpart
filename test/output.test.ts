import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureMainCheckout, exportApp, mergeBanner, readOutput, saveOutput, suggestOutput } from "../src/output/output";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "out-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=Me", "-c", "user.email=me@example.com", ...a], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const put = (f: string, text: string) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };

/** A project home with built slices: each has a build state and a workspace holding generated/<project>/<slice>/. */
function built(slices: Record<string, "green" | "failed" | "needs-attention">) {
  const home = tmp();
  for (const [slice, state] of Object.entries(slices)) {
    const wt = path.join(home, "worktrees", slice), gen = path.join(wt, "generated", "shop", slice);
    put(path.join(gen, "contract.openapi.json"), `{"slice":"${slice}"}`);
    put(path.join(gen, "_adapters.ts"), `export const a = "${slice}";`); put(path.join(gen, "slice.json"), `{"slice":"${slice}"}`);
    put(path.join(gen, "checkpoints", slice, "src", "screens", `${slice}.ts`), `export const ${slice} = 1;`);
    put(path.join(gen, "specs", `${slice}.open.1.spec.json`), "{}");
    put(path.join(gen, "node_modules", "junk", "x.js"), "junk");
    put(path.join(wt, "package.json"), "{}"); // the factory's own files are not the app
    put(path.join(home, "build", slice, "state.json"), JSON.stringify({ slice, project: "shop", state, wave: 2, waves: 2, startedAt: "x", worktree: wt, log: "l" }));
  }
  return home;
}

describe("where the app source code goes by default", () => {
  it("a subfolder of the folder the session runs in, named after the web app", () => {
    expect(suggestOutput("/work/session", "saas-starter")).toBe(path.join("/work/session", "saas-starter-mobile"));
  });
  it("keeps the name safe: odd characters become dashes, an empty name still gives a folder", () => {
    expect(suggestOutput("/s", "My App / v2!")).toBe(path.join("/s", "My-App-v2-mobile"));
    expect(suggestOutput("/s", "")).toBe(path.join("/s", "app-mobile"));
    expect(suggestOutput("/s", "../../etc")).toBe(path.join("/s", "etc-mobile"));
  });
});

describe("remembering the choice", () => {
  it("saves the folder as an absolute path and reads it back; nothing saved reads as null", () => {
    const home = tmp();
    expect(readOutput(home)).toBeNull();
    saveOutput(home, "relative/where");
    expect(readOutput(home)).toBe(path.resolve("relative/where"));
  });
});

const HOME_TS = (home: string) => path.join(home, "worktrees", "home", "generated", "shop", "home", "checkpoints", "home", "src", "screens", "home.ts");
const MAIN_TS = (out: string) => path.join(out, "src", "screens", "home.ts");

describe("the main checkout", () => {
  it("is made on the spot for a new or empty folder: a git repository with a first commit, so there is always something to merge into", () => {
    const out = path.join(tmp(), "app");
    const r = ensureMainCheckout(out);
    expect(r.created).toBe(true);
    expect(git(out, "rev-list", "--count", "HEAD")).toBe("1");
    expect(ensureMainCheckout(out).created).toBe(false);
    expect(ensureMainCheckout(tmp()).created).toBe(true);
  });
  it("adopts an existing repository as it is, on whatever branch it is on", () => {
    const out = tmp(); git(out, "init", "-q"); put(path.join(out, "mine.txt"), "mine"); git(out, "add", "."); git(out, "commit", "-q", "-m", "mine");
    expect(ensureMainCheckout(out)).toMatchObject({ created: false });
  });
  it("refuses a folder that has other things in it but is not a repository, and changes nothing", () => {
    const out = tmp(); put(path.join(out, "mine.txt"), "keep");
    expect(() => ensureMainCheckout(out)).toThrow(/not empty|not a git/i);
    expect(readFileSync(path.join(out, "mine.txt"), "utf8")).toBe("keep");
    expect(existsSync(path.join(out, ".git"))).toBe(false);
  });
});

describe("merging the built slices into the main checkout", () => {
  it("makes the checkout a repository and merges each green slice in, without installed packages or the factory's own files", () => {
    const home = built({ home: "green", pricing: "green" }), out = path.join(tmp(), "shop-mobile");
    const r = exportApp({ home, out });
    expect(r.slices.map((x) => [x.slice, x.state]).sort()).toEqual([["home", "merged"], ["pricing", "merged"]]);
    const files = git(out, "ls-files").split("\n");
    // The main checkout is an app: screens under src/, the server routes' source under server/<slice>/, the approved specs under specs/<slice>/.
    expect(files).toEqual(expect.arrayContaining(["src/screens/home.ts", "src/screens/pricing.ts", "server/pricing/contract.openapi.json", "server/home/_adapters.ts", "specs/home/home.open.1.spec.json"]));
    expect(files.some((f) => /node_modules|package\.json/.test(f))).toBe(false);
    expect(git(out, "log", "--format=%s")).toMatch(/home/);
    expect(git(out, "status", "--porcelain")).toBe("");
  });
  it("only slices that finished green are merged; the others are reported with their state", () => {
    const home = built({ home: "green", dashboard: "needs-attention", pricing: "failed" }), out = path.join(tmp(), "o");
    const r = exportApp({ home, out });
    expect(r.slices.map((x) => x.slice)).toEqual(["home"]);
    expect(r.skipped).toEqual(expect.arrayContaining([{ slice: "dashboard", reason: "needs-attention" }, { slice: "pricing", reason: "failed" }]));
    expect(existsSync(path.join(out, "server", "dashboard"))).toBe(false);
  });
  it("keeps the history and files of an existing repository, and adds the slices on its current branch", () => {
    const out = tmp(); git(out, "init", "-q"); put(path.join(out, "mine.txt"), "mine"); git(out, "add", "."); git(out, "commit", "-q", "-m", "my first commit");
    const branch = git(out, "rev-parse", "--abbrev-ref", "HEAD");
    exportApp({ home: built({ home: "green" }), out });
    expect(git(out, "ls-files").split("\n")).toEqual(expect.arrayContaining(["mine.txt", "server/home/contract.openapi.json"]));
    expect(git(out, "log", "--format=%s")).toContain("my first commit");
    expect(git(out, "rev-parse", "--abbrev-ref", "HEAD")).toBe(branch);
  });
  it("merging the same finished work again changes nothing", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    exportApp({ home, out }); const before = git(out, "rev-parse", "HEAD");
    expect(exportApp({ home, out }).slices[0]).toMatchObject({ state: "unchanged" });
    expect(git(out, "rev-parse", "HEAD")).toBe(before);
  });
  it("a rebuild merges in cleanly next to the person's own edits to other files", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    exportApp({ home, out });
    put(path.join(out, "NOTES.md"), "my notes"); git(out, "add", "."); git(out, "commit", "-q", "-m", "my notes");
    put(HOME_TS(home), "export const home = 2;");
    expect(exportApp({ home, out }).slices[0]).toMatchObject({ state: "merged" });
    expect(readFileSync(MAIN_TS(out), "utf8")).toContain("= 2");
    expect(readFileSync(path.join(out, "NOTES.md"), "utf8")).toBe("my notes");
  });
  it("a rebuild takes away screens the slice no longer has, and never touches files the person added next to them", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    const cp = path.join(home, "worktrees", "home", "generated", "shop", "home", "checkpoints");
    put(path.join(cp, "old", "src", "screens", "old.ts"), "export const old = 1;");
    exportApp({ home, out });
    expect(existsSync(path.join(out, "src", "screens", "old.ts"))).toBe(true);
    put(path.join(out, "src", "screens", "mine.ts"), "export const mine = 1;"); git(out, "add", "."); git(out, "commit", "-q", "-m", "my screen");
    rmSync(path.join(cp, "old"), { recursive: true }); put(HOME_TS(home), "export const home = 5;");
    expect(exportApp({ home, out }).slices[0]).toMatchObject({ state: "merged" });
    expect(existsSync(path.join(out, "src", "screens", "old.ts"))).toBe(false);
    expect(existsSync(path.join(out, "src", "screens", "mine.ts"))).toBe(true);
    expect(readFileSync(MAIN_TS(out), "utf8")).toContain("= 5");
  });
  it("a CONFLICT stops the merge, leaves the main checkout exactly as it was, and keeps the agents' work safe on its own branch", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    exportApp({ home, out });
    put(MAIN_TS(out), "export const home = 'the person edited this';"); git(out, "commit", "-qam", "my edit");
    const mine = git(out, "rev-parse", "HEAD");
    put(HOME_TS(home), "export const home = 'the agent rebuilt this';");
    const m = exportApp({ home, out }).slices[0]!;
    expect(m.state).toBe("conflict");
    if (m.state !== "conflict") throw new Error("expected a conflict");
    expect(m.files).toEqual(["src/screens/home.ts"]);
    expect(m.branch).toBe("counterpart/home");
    expect(m.command).toBe("git merge counterpart/home");
    expect(git(out, "rev-parse", "HEAD")).toBe(mine);
    expect(git(out, "status", "--porcelain")).toBe("");
    expect(readFileSync(MAIN_TS(out), "utf8")).toContain("the person edited this");
    expect(git(out, "show", "counterpart/home:src/screens/home.ts")).toContain("the agent rebuilt this");
  });
  it("is blocked, not forced, when the main checkout has uncommitted changes", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    exportApp({ home, out });
    put(MAIN_TS(out), "unsaved work"); put(HOME_TS(home), "export const home = 3;");
    const m = exportApp({ home, out }).slices[0]!;
    expect(m).toMatchObject({ state: "blocked" });
    expect(m.state === "blocked" && m.reason).toMatch(/uncommitted/i);
    expect(readFileSync(MAIN_TS(out), "utf8")).toBe("unsaved work");
  });
  it("is blocked when the main checkout is not on a branch", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    exportApp({ home, out }); git(out, "checkout", "-q", "--detach");
    put(HOME_TS(home), "export const home = 4;");
    const m = exportApp({ home, out }).slices[0]!;
    expect(m.state === "blocked" && m.reason).toMatch(/branch/i);
  });
  it("says so when there is nothing green, and creates nothing", () => {
    const home = built({ home: "failed" }), out = path.join(tmp(), "o");
    expect(() => exportApp({ home, out })).toThrow(/no slice.*green/i);
    expect(existsSync(out)).toBe(false);
  });
  it("saves the chosen folder with the project, so later steps know it", () => {
    const home = built({ home: "green" }), out = path.join(tmp(), "o");
    exportApp({ home, out });
    expect(readOutput(home)).toBe(out);
  });
});

describe("announcing a merge that did not happen", () => {
  it("a conflict is a loud banner naming the slice, the folder, every file and the command to finish it by hand", () => {
    const b = mergeBanner({ state: "conflict", slice: "home", files: ["home/a.ts", "home/b.ts"], branch: "counterpart/home", command: "git merge counterpart/home" }, "/work/app");
    expect(b).toMatch(/MERGE CONFLICT/);
    for (const x of ["home", "/work/app", "home/a.ts", "home/b.ts", "git merge counterpart/home", "untouched"]) expect(b).toContain(x);
  });
  it("a blocked merge is announced just as loudly, with the reason", () => {
    const b = mergeBanner({ state: "blocked", slice: "home", reason: "The main checkout has uncommitted changes." }, "/work/app");
    expect(b).toMatch(/MERGE BLOCKED/); expect(b).toContain("uncommitted");
  });
  it("a good merge has no banner", () => {
    expect(mergeBanner({ state: "merged", slice: "home", commit: "abc" }, "/x")).toBe("");
    expect(mergeBanner({ state: "unchanged", slice: "home" }, "/x")).toBe("");
  });
});
