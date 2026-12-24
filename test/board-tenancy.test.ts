import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { openBoard } from "../src/fleet/board";

const now = new Date("2026-12-21T10:00:00Z");
const lease = 60_000;

describe("claim board with separate accounts on one database", () => {
  it("keeps each account's tasks, claims and paths apart, even with the same task ids and file paths", async () => {
    const db = new PGlite();
    const a = await openBoard({ db, tenant: "acme" });
    const b = await openBoard({ db, tenant: "beta" });
    await a.enqueue({ id: "t1", title: "acme task", paths: ["src/x.ts"] });
    await b.enqueue({ id: "t1", title: "beta task", paths: ["src/x.ts"] });
    expect((await a.status(now)).map((t) => t.title)).toEqual(["acme task"]);
    expect((await b.status(now)).map((t) => t.title)).toEqual(["beta task"]);
    const ta = await a.next({ worker: "w", leaseMs: lease, now });
    const tb = await b.next({ worker: "w", leaseMs: lease, now }); // same path, other account: no conflict
    expect(ta?.taskId).toBe("t1");
    expect(tb?.taskId).toBe("t1");
    expect(await a.heartbeat({ claimId: tb!.claimId, worker: "w", leaseMs: lease, now })).toBe(false); // acme cannot touch beta's claim
    expect(await a.release({ claimId: tb!.claimId, worker: "w" })).toBe(false);
    expect(await b.complete({ taskId: "t1", worker: "w" })).toBe(true);
    expect((await a.status(now))[0]!.state).toBe("claimed");
    expect((await b.status(now))[0]!.state).toBe("done");
  });

  it("an account cannot see another's tasks even by asking for them", async () => {
    const db = new PGlite();
    const a = await openBoard({ db, tenant: "acme" });
    const b = await openBoard({ db, tenant: "beta" });
    await a.enqueue({ id: "secret", title: "acme only", paths: ["p"] });
    expect(await b.next({ worker: "w", leaseMs: lease, now })).toBeNull();
    expect(await b.complete({ taskId: "secret", worker: "w" })).toBe(false);
  });

  it("refuses a tenant name that is not plain", async () => {
    await expect(openBoard({ tenant: "x'; drop table tasks;--" })).rejects.toThrow();
  });
});
