import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { planInstall, runInstall } from "../src/project/install";
import type { Child } from "../src/convert/spawn";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "in-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const app = (files: Record<string, string>) => { const d = tmp(); for (const [f, t] of Object.entries(files)) { mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); writeFileSync(path.join(d, f), t); } return d; };

describe("choosing the install command from the app's own files", () => {
  it("pnpm lockfile -> pnpm (through npx, so it need not be installed), frozen to the lockfile", () => {
    const p = planInstall(app({ "package.json": "{}", "pnpm-lock.yaml": "x" }));
    expect(p).toMatchObject({ manager: "pnpm", command: "npx", args: ["-y", "pnpm@10", "install", "--frozen-lockfile"] });
    expect(p.display).toBe("npx -y pnpm@10 install --frozen-lockfile");
  });
  it("the packageManager field names the pnpm version", () => {
    expect(planInstall(app({ "package.json": JSON.stringify({ packageManager: "pnpm@9.1.0+sha1.abc" }), "pnpm-lock.yaml": "x" })).args).toEqual(["-y", "pnpm@9.1.0", "install", "--frozen-lockfile"]);
  });
  it("npm lockfile -> npm ci; yarn lockfile -> yarn; bun lockfile -> bun; no lockfile -> npm install", () => {
    expect(planInstall(app({ "package.json": "{}", "package-lock.json": "{}" }))).toMatchObject({ manager: "npm", command: "npm", args: ["ci"] });
    expect(planInstall(app({ "package.json": "{}", "yarn.lock": "x" }))).toMatchObject({ manager: "yarn", command: "npx", args: ["-y", "yarn@1", "install", "--frozen-lockfile"] });
    expect(planInstall(app({ "package.json": "{}", "bun.lock": "x" }))).toMatchObject({ manager: "bun", command: "npx", args: ["-y", "bun", "install", "--frozen-lockfile"] });
    expect(planInstall(app({ "package.json": "{}" }))).toMatchObject({ manager: "npm", args: ["install"] });
  });
});

describe("running the install", () => {
  const fake = (code: number, lines: string[] = [], seen: { env?: Record<string, string>; cwd?: string; killed?: boolean } = {}) =>
    (_f: string, _a: string[], o: { cwd: string; logFile: string; env?: Record<string, string> }): Child => {
      seen.env = o.env; seen.cwd = o.cwd;
      let finish: (c: number) => void = () => {}; const done = new Promise<number>((r) => { finish = r; });
      setTimeout(() => { for (const l of lines) appendFileSync(o.logFile, l + "\n"); setTimeout(() => finish(code), 30); }, 10);
      return { pid: 1, done, kill: () => { seen.killed = true; finish(143); } };
    };
  it("succeeds when the command does, in the app's folder, and reports the last line of output as progress", async () => {
    const web = app({ "package.json": "{}", "pnpm-lock.yaml": "x" }), seen: { env?: Record<string, string>; cwd?: string } = {}, progress: string[] = [];
    const r = await runInstall(planInstall(web), { logDir: tmp(), spawn: fake(0, ["Progress: resolved 10", "Progress: resolved 20"], seen), onProgress: (t) => progress.push(t), pollMs: 10 });
    expect(r).toEqual({ ok: true }); expect(seen.cwd).toBe(web);
    expect(progress.some((t) => /resolved/.test(t))).toBe(true);
  });
  it("passes a small environment, never the caller's secrets", async () => {
    process.env.COUNTERPART_TEST_SECRET = "hunter2"; const seen: { env?: Record<string, string> } = {};
    await runInstall(planInstall(app({ "package.json": "{}" })), { logDir: tmp(), spawn: fake(0, [], seen), pollMs: 10 });
    delete process.env.COUNTERPART_TEST_SECRET;
    expect(seen.env).toBeDefined(); expect(JSON.stringify(seen.env)).not.toContain("hunter2");
    expect(Object.keys(seen.env!)).toEqual(expect.arrayContaining(["PATH", "HOME"]));
  });
  it("a failing install says so with the last lines of its output", async () => {
    const r = await runInstall(planInstall(app({ "package.json": "{}" })), { logDir: tmp(), spawn: fake(1, ["a", "b", "ERR_PNPM_NO_MATCHING_VERSION foo@9"], {}), pollMs: 10 });
    expect(r.ok).toBe(false); expect((r as { message: string }).message).toMatch(/exit code 1.*ERR_PNPM_NO_MATCHING_VERSION/s);
  });
  it("stopping ends the install and says it was stopped", async () => {
    const control = { stopped: false }, seen: { killed?: boolean } = {};
    const p = runInstall(planInstall(app({ "package.json": "{}" })), { logDir: tmp(), spawn: (f, a, o) => { const c = fake(0, [], seen)(f, a, o); const done = new Promise<number>(() => {}); return { pid: 1, done: Promise.race([done, new Promise<number>((r) => { (c as Child).done.then(() => {}); setTimeout(() => r(143), 80); })]), kill: () => { seen.killed = true; } }; }, control, pollMs: 10 });
    setTimeout(() => { control.stopped = true; }, 30);
    const r = await p;
    expect(seen.killed).toBe(true); expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/stopped/i) });
  });
});
