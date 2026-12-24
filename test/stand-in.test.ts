import { describe, it, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { adapters, buildPrompt } from "../src/harness/harness";
import { harnessCatalogue, configSchema, resolveAgent } from "../src/config/config";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "si-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("the stand-in agent (no AI, for trying the whole path)", () => {
  const task = { id: "t1", brief: "do it", paths: ["generated/shop/dashboard/slice.json", "generated/shop/dashboard/checkpoints/home/src/screens/home.ts", "generated/shop/dashboard/notes.md"], untrusted: [] };
  it("is in the list of tools and can be chosen as an agent", () => {
    expect(harnessCatalogue.map((h) => h.id)).toContain("stand-in");
    const c = configSchema.parse({ version: 1, connectors: [], agents: [{ id: "try", harness: "stand-in", sandbox: "local", maxTokens: 1000, maxAttempts: 1 }], defaults: {} });
    expect(resolveAgent(c, "try").adapter.name).toBe("stand-in");
  });
  it("writes a small placeholder in each file it was given, and nothing anywhere else", () => {
    const cwd = tmp();
    const cmd = adapters["stand-in"]!.command(buildPrompt(task), task);
    const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    for (const p of task.paths) expect(existsSync(path.join(cwd, p)), p).toBe(true);
    expect(readdirSync(cwd)).toEqual(["generated"]);
    expect(JSON.parse(readFileSync(path.join(cwd, task.paths[0]!), "utf8"))).toEqual({});
    expect(readFileSync(path.join(cwd, task.paths[1]!), "utf8")).toMatch(/placeholder/i);
  });
  it("refuses a path that would leave the folder", () => {
    const cwd = tmp();
    const bad = { ...task, paths: ["../escape.txt", "/tmp/abs.txt", "ok/file.txt"] };
    const cmd = adapters["stand-in"]!.command(buildPrompt(bad), bad);
    const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: "utf8" });
    expect(existsSync(path.join(cwd, "ok", "file.txt"))).toBe(true);
    expect(existsSync(path.join(path.dirname(cwd), "escape.txt"))).toBe(false);
    expect(existsSync("/tmp/abs.txt")).toBe(false);
    expect(r.stdout).toMatch(/skipped/i);
  });
  it("reports no token use, so its cost is not mixed into the averages", async () => {
    const { parseUsage } = await import("../src/harness/harness");
    expect(parseUsage("stand-in", "anything")).toBeNull();
  });
});
