// The one command people type: `counterpart <command>`. Built-in commands answer without starting anything heavy;
// the rest run the factory's scripts from wherever the person is standing.
import { describe, it, expect, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PRODUCT_COMMANDS } from "../bin/commands.mjs";

const BIN = path.resolve("bin/counterpart.mjs");
const run = (args: string[], cwd = process.cwd()) => new Promise<{ code: number; out: string; err: string }>((ok) => execFile(process.execPath, [BIN, ...args], { cwd, encoding: "utf8" }, (e, out, err) => ok({ code: e ? ((e as { code?: number }).code ?? 1) : 0, out, err })));
const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "bin-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("counterpart (the command)", () => {
  it("lists what it can do when asked for help, or given nothing", async () => {
    for (const args of [["--help"], []]) {
      const r = await run(args);
      expect(r.code).toBe(0);
      for (const c of ["derive", "build", "export", "run-app", "install-skills", "doctor"]) expect(r.out, c).toContain(c);
    }
  });
  it("says its version, which is the package's", async () => {
    const r = await run(["--version"]);
    expect(r.out.trim()).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
  });
  it("says where the factory is installed", async () => {
    expect((await run(["where"])).out.trim()).toBe(path.resolve("."));
  });
  it("refuses a command it does not know, and names the ones it does", async () => {
    const r = await run(["frobnicate"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/not a counterpart command/i);
    expect(r.err).toContain("derive");
  });
  it("runs a script from where the person stands, passing the arguments and the exit code through", async () => {
    const r = await run(["derive"], tmp()); // no folder given: derive prints its own usage and exits 2
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/usage: tsx scripts\/derive\.ts|usage.*derive/i);
  });
  it("every command it offers is a script in this package", () => {
    for (const c of PRODUCT_COMMANDS) expect(existsSync(`scripts/${c}.ts`), c).toBe(true);
  });
});

describe("counterpart install-skills", () => {
  it("copies both skills into the folder it is given, and says so", async () => {
    const d = tmp();
    const r = await run(["install-skills", "--dir", d]);
    expect(r.code).toBe(0);
    expect(readdirSync(d).sort()).toEqual(["counterpart-build", "counterpart-specs"]);
    expect(existsSync(path.join(d, "counterpart-specs/SKILL.md"))).toBe(true);
    expect(r.out).toMatch(/installed 2/i);
  });
  it("does nothing the second time, and does not overwrite a skill the person has edited unless asked", async () => {
    const d = tmp();
    await run(["install-skills", "--dir", d]);
    expect((await run(["install-skills", "--dir", d])).out).toMatch(/already up to date/i);
    const f = path.join(d, "counterpart-build/SKILL.md");
    writeFileSync(f, readFileSync(f, "utf8") + "\nmy own note\n");
    const r = await run(["install-skills", "--dir", d]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/--force/);
    expect(readFileSync(f, "utf8")).toContain("my own note");
    expect((await run(["install-skills", "--dir", d, "--force"])).code).toBe(0);
    expect(readFileSync(f, "utf8")).not.toContain("my own note");
  });
  it("installs for one project with --project, into .claude/skills of the folder it is run in", async () => {
    const d = tmp();
    const r = await run(["install-skills", "--project"], d);
    expect(r.code).toBe(0);
    expect(existsSync(path.join(d, ".claude/skills/counterpart-specs/SKILL.md"))).toBe(true);
  });
});

describe("counterpart doctor", () => {
  it("checks what the factory needs and says how to fix what is missing", async () => {
    const r = await run(["doctor", "--json"]);
    const checks: { name: string; ok: boolean; fix?: string }[] = JSON.parse(r.out);
    expect(checks.map((c) => c.name)).toEqual(expect.arrayContaining(["node 22 or newer", "git", "browser for recording (Chromium)", "swift compiler (optional)"]));
    expect(checks.find((c) => c.name === "node 22 or newer")!.ok).toBe(true);
    for (const c of checks.filter((x) => !x.ok)) expect(c.fix, c.name).toBeTruthy();
  }, 60000);
});
