import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { openBoard, type Board } from "../src/fleet/board";

const T0 = new Date("2026-06-15T10:00:00Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);
let board: Board;
beforeEach(async () => {
  board = await openBoard();
  await board.enqueue({ id: "list", title: "Appraisals list", paths: ["src/screens/appraisals-list.ts"] });
  await board.enqueue({ id: "detail", title: "Appraisal detail", paths: ["src/screens/appraisal-detail.ts"] });
  await board.enqueue({ id: "form", title: "Supervisor feedback form", paths: ["src/screens/supervisor-feedback.ts"] });
  await board.enqueue({ id: "shared", title: "Shared components", paths: ["src/screens"] });
});
afterEach(() => board.close());

const next = (worker: string, now = T0) => board.next({ worker, leaseMs: 60_000, now });

describe("scheduler", () => {
  it("hands three workers three different tasks, and holds back the one that overlaps them all", async () => {
    const got = await Promise.all([next("w1"), next("w2"), next("w3")]);
    expect(got.map((g) => g?.taskId).sort()).toEqual(["detail", "form", "list"]);
    expect(await next("w4")).toBeNull();
  });

  it("serves the overlapping task only once the others are finished", async () => {
    const got = await Promise.all([next("w1"), next("w2"), next("w3")]);
    for (const g of got) await board.complete({ taskId: g!.taskId, worker: g!.worker });
    const last = await next("w4", at(5));
    expect(last).toMatchObject({ taskId: "shared", worker: "w4" });
  });

  it("never serves a finished task again", async () => {
    const a = (await next("w1"))!;
    await board.complete({ taskId: a.taskId, worker: "w1" });
    const seen: string[] = [a.taskId];
    for (const w of ["w1", "w1", "w1", "w1"]) {
      const g = await next(w, at(1));
      if (g) {
        seen.push(g.taskId);
        await board.complete({ taskId: g.taskId, worker: w });
      }
    }
    expect(seen.sort()).toEqual(["detail", "form", "list", "shared"]);
  });

  it("a worker that dies loses its task after the lease, and another worker picks it up", async () => {
    const a = (await next("w1"))!;
    await next("w2");
    await next("w3");
    expect(await next("w4", at(30))).toBeNull();
    const again = await next("w4", at(61));
    expect(again?.taskId).toBe(a.taskId); // the first-queued task, orphaned
    expect(again?.worker).toBe("w4");
  });

  it("a worker cannot complete a task it no longer holds", async () => {
    const a = (await next("w1"))!;
    await next("w4", at(61)); // takes over after expiry
    expect(await board.complete({ taskId: a.taskId, worker: "w1" })).toBe(false);
  });

  it("reports the board state", async () => {
    await next("w1");
    const s = await board.status(T0);
    expect(s.find((t) => t.id === "list")).toMatchObject({ state: "claimed", worker: "w1" });
    expect(s.find((t) => t.id === "shared")).toMatchObject({ state: "pending" });
  });
});
