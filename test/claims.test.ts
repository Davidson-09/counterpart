import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { openBoard, type Board } from "../src/fleet/board";

const T0 = new Date("2026-06-15T10:00:00Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);
let board: Board;
beforeEach(async () => {
  board = await openBoard();
});
afterEach(() => board.close());

describe("claims", () => {
  it("grants a claim when nothing overlaps", async () => {
    const c = await board.claim({ worker: "w1", paths: ["src/screens/a.ts"], leaseMs: 60_000, now: T0 });
    expect(c.ok).toBe(true);
  });

  it.each([
    ["the same file", ["src/screens/a.ts"], ["src/screens/a.ts"]],
    ["a file inside a claimed directory", ["src/screens"], ["src/screens/a.ts"]],
    ["a directory containing a claimed file", ["src/screens/a.ts"], ["src/screens"]],
    ["one of several paths", ["src/x.ts", "src/screens/a.ts"], ["src/y.ts", "src/screens/a.ts"]],
  ])("refuses %s", async (_n, first, second) => {
    expect((await board.claim({ worker: "w1", paths: first, leaseMs: 60_000, now: T0 })).ok).toBe(true);
    const r = await board.claim({ worker: "w2", paths: second, leaseMs: 60_000, now: at(1) });
    expect(r).toMatchObject({ ok: false, heldBy: "w1" });
  });

  it("allows disjoint paths, including names that merely share a prefix", async () => {
    expect((await board.claim({ worker: "w1", paths: ["src/screens/a.ts"], leaseMs: 60_000, now: T0 })).ok).toBe(true);
    expect((await board.claim({ worker: "w2", paths: ["src/screens/a.tsx"], leaseMs: 60_000, now: T0 })).ok).toBe(true);
    expect((await board.claim({ worker: "w3", paths: ["src/screens-old"], leaseMs: 60_000, now: T0 })).ok).toBe(true);
  });

  it("treats underscores and percent signs literally", async () => {
    expect((await board.claim({ worker: "w1", paths: ["src/a_b.ts"], leaseMs: 60_000, now: T0 })).ok).toBe(true);
    expect((await board.claim({ worker: "w2", paths: ["src/axb.ts"], leaseMs: 60_000, now: T0 })).ok).toBe(true);
  });

  it("an expired lease frees the paths", async () => {
    const first = await board.claim({ worker: "w1", paths: ["src/a.ts"], leaseMs: 60_000, now: T0 });
    expect((await board.claim({ worker: "w2", paths: ["src/a.ts"], leaseMs: 60_000, now: at(59) })).ok).toBe(false);
    expect((await board.claim({ worker: "w2", paths: ["src/a.ts"], leaseMs: 60_000, now: at(61) })).ok).toBe(true);
    // the first worker has lost its lease and must find out
    if (!first.ok) throw new Error("setup");
    expect(await board.heartbeat({ claimId: first.claimId, worker: "w1", leaseMs: 60_000, now: at(62) })).toBe(false);
  });

  it("a heartbeat extends the lease", async () => {
    const c = await board.claim({ worker: "w1", paths: ["src/a.ts"], leaseMs: 60_000, now: T0 });
    if (!c.ok) throw new Error("setup");
    expect(await board.heartbeat({ claimId: c.claimId, worker: "w1", leaseMs: 60_000, now: at(50) })).toBe(true);
    expect((await board.claim({ worker: "w2", paths: ["src/a.ts"], leaseMs: 60_000, now: at(100) })).ok).toBe(false);
    expect((await board.claim({ worker: "w2", paths: ["src/a.ts"], leaseMs: 60_000, now: at(111) })).ok).toBe(true);
  });

  it("release frees the paths, and only the owner can release", async () => {
    const c = await board.claim({ worker: "w1", paths: ["src/a.ts"], leaseMs: 60_000, now: T0 });
    if (!c.ok) throw new Error("setup");
    expect(await board.release({ claimId: c.claimId, worker: "w2" })).toBe(false);
    expect((await board.claim({ worker: "w2", paths: ["src/a.ts"], leaseMs: 60_000, now: at(1) })).ok).toBe(false);
    expect(await board.release({ claimId: c.claimId, worker: "w1" })).toBe(true);
    expect((await board.claim({ worker: "w2", paths: ["src/a.ts"], leaseMs: 60_000, now: at(2) })).ok).toBe(true);
  });

  it("when workers race for the same path exactly one wins", async () => {
    const results = await Promise.all(
      ["w1", "w2", "w3", "w4", "w5"].map((worker) => board.claim({ worker, paths: ["src/screens/index.ts"], leaseMs: 60_000, now: T0 })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});

describe("task briefs", () => {
  it("hands the whole brief and spec list to the worker who takes the task, not just its id", async () => {
    await board.enqueue({ id: "t1", title: "Screen", paths: ["src/screens/a.ts"], brief: "Build the screen.\nRead the web page first.", specs: ["a.open", "a.tap"] });
    const a = await board.next({ worker: "w1", leaseMs: 60_000, now: T0 });
    expect(a).toMatchObject({ taskId: "t1", brief: "Build the screen.\nRead the web page first.", specs: ["a.open", "a.tap"] });
  });

  it("still takes a task that has no brief", async () => {
    await board.enqueue({ id: "t2", title: "Plain", paths: ["src/b.ts"] });
    expect(await board.next({ worker: "w1", leaseMs: 60_000, now: T0 })).toMatchObject({ taskId: "t2", brief: null, specs: [] });
  });
});
