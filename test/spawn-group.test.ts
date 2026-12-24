import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, realpathSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnGroup } from "../src/convert/spawn";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = async (f: () => boolean, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

describe("spawnGroup: stopping a job stops everything it started", () => {
  it("kill ends the child and its grandchildren", async () => {
    const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sg-"))); const pidFile = path.join(d, "grand.pid");
    const c = spawnGroup("sh", ["-c", `sleep 60 & echo $! > ${pidFile}; wait`], { cwd: d, logFile: path.join(d, "log") });
    expect(await wait(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "")).toBe(true);
    const grand = Number(readFileSync(pidFile, "utf8").trim());
    expect(alive(grand)).toBe(true);
    c.kill();
    expect(await c.done).not.toBe(0);
    expect(await wait(() => !alive(grand))).toBe(true);
  });
  it("reports the exit code, and 127 when the program cannot start", async () => {
    const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sg-")));
    expect(await spawnGroup("sh", ["-c", "exit 3"], { cwd: d, logFile: path.join(d, "l") }).done).toBe(3);
    expect(await spawnGroup("no-such-program-xyz", [], { cwd: d, logFile: path.join(d, "l2") }).done).toBe(127);
  });
  it("kill after the job ended does nothing", async () => {
    const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sg-")));
    const c = spawnGroup("sh", ["-c", "exit 0"], { cwd: d, logFile: path.join(d, "l") });
    await c.done; expect(() => c.kill()).not.toThrow();
  });
});
