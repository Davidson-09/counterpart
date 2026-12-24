import { describe, it, expect } from "vitest";
import { openBoard } from "../src/fleet/board";
import { memoryStore } from "../src/store/store";
import { auditedBoard } from "../src/audit/board";
import { readAudit, verifyAudit } from "../src/audit/audit";

describe("board with an audit log", () => {
  it("writes who enqueued, took, finished and released work, and the log verifies", async () => {
    const t = memoryStore().tenant("acme");
    const b = auditedBoard(await openBoard(), t, "acme-run");
    const now = new Date("2026-12-21T10:00:00Z");
    await b.enqueue({ id: "t1", title: "T", paths: ["a/x.ts"] });
    const a = await b.next({ worker: "w1", leaseMs: 60_000, now });
    expect(a?.taskId).toBe("t1");
    expect(await b.complete({ taskId: "t1", worker: "w1" })).toBe(true);
    expect(await b.complete({ taskId: "t1", worker: "w2" })).toBe(false);
    const log = await readAudit(t);
    expect(log.map((e) => `${e.actor} ${e.action} ${e.target}`)).toEqual([
      "acme-run task.enqueue t1", "w1 task.claim t1", "w1 task.complete t1", "w2 task.complete-refused t1",
    ]);
    expect(await verifyAudit(t)).toMatchObject({ ok: true, entries: 4 });
    await b.close();
  });
});
