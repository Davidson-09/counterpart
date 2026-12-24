import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { committedTasks, pendingTasks, waveIsDone } from "../src/harness/resume";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rs-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" });
const repo = (subjects: string[]) => { const d = tmp(); git(d, "init", "-q"); subjects.forEach((s, i) => { writeFileSync(path.join(d, `f${i}`), String(i)); git(d, "add", "."); git(d, "commit", "-q", "-m", s); }); return d; };

describe("what a workspace already finished", () => {
  it("reads the tasks that were committed green (the worker commits '<task id>: green' after each one)", () => {
    const d = repo(["Approved specs for home", "home.t1: green", "something else", "home.screen.home: green"]);
    expect([...committedTasks(d)].sort()).toEqual(["home.screen.home", "home.t1"]);
  });
  it("is empty for a folder that is not a git repository, or has no commits", () => {
    expect(committedTasks(tmp()).size).toBe(0);
    const d = tmp(); git(d, "init", "-q"); expect(committedTasks(d).size).toBe(0);
  });
  it("leaves out tasks already done, keeping the order of the rest", () => {
    const tasks = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(pendingTasks(tasks, new Set(["a", "c"]))).toEqual([{ id: "b" }]);
    expect(pendingTasks(tasks, new Set())).toEqual(tasks);
  });
  it("a wave is done only when every one of its tasks is, and an empty wave is not 'done'", () => {
    expect(waveIsDone([{ id: "a" }, { id: "b" }], new Set(["a", "b", "x"]))).toBe(true);
    expect(waveIsDone([{ id: "a" }, { id: "b" }], new Set(["a"]))).toBe(false);
    expect(waveIsDone([], new Set(["a"]))).toBe(false);
  });
});
