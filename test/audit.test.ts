import { describe, it, expect } from "vitest";
import { memoryStore } from "../src/store/store";
import { DEFAULT_RETENTION_DAYS, appendAudit, readAudit, verifyAudit, enforceRetention } from "../src/audit/audit";

const day = 86_400_000;
const T0 = Date.parse("2026-12-01T00:00:00Z");
const fresh = () => memoryStore().tenant("acme");

describe("audit log", () => {
  it("records who did what, in order, and reads it back", async () => {
    const t = fresh();
    await appendAudit(t, { at: T0, actor: "agent:w1", action: "task.claim", target: "leave-screen-a" });
    await appendAudit(t, { at: T0 + 1000, actor: "agent:w1", action: "task.complete", target: "leave-screen-a", detail: { tokens: 9 } });
    const log = await readAudit(t);
    expect(log.map((e) => e.action)).toEqual(["task.claim", "task.complete"]);
    expect(log[1]?.detail).toEqual({ tokens: 9 });
    expect(await verifyAudit(t)).toEqual({ ok: true, entries: 2 });
  });

  it("never stores secrets: values under secret-looking names and token-shaped strings are blanked", async () => {
    const t = fresh();
    await appendAudit(t, { at: T0, actor: "a", action: "x", target: "y", detail: { password: "hunter2", apiKey: "k", note: "uses sk-ant-abcdefghijklmnopqrstuvwx and eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def", fine: "ok" } });
    const raw = JSON.stringify(await readAudit(t));
    expect(raw).not.toMatch(/hunter2|sk-ant-|eyJhbGci/);
    expect(raw).toContain("[hidden]");
    expect(raw).toContain('"fine":"ok"');
  });

  it("notices an edited entry and a removed entry", async () => {
    const t = fresh();
    for (let i = 0; i < 4; i++) await appendAudit(t, { at: T0 + i, actor: "a", action: "step", target: String(i) });
    const raw = (await t.list("audit")) as { id: string; target: string }[];
    await t.put("audit", raw[1]!.id, { ...raw[1]!, target: "tampered" });
    expect(await verifyAudit(t)).toMatchObject({ ok: false });
    const t2 = fresh();
    for (let i = 0; i < 4; i++) await appendAudit(t2, { at: T0 + i, actor: "a", action: "step", target: String(i) });
    const raw2 = (await t2.list("audit")) as { id: string }[];
    await t2.delete("audit", raw2[2]!.id);
    const v = await verifyAudit(t2);
    expect(v.ok).toBe(false);
  });

  it("retention drops entries older than the limit, keeps the rest, and the log still verifies", async () => {
    const t = fresh();
    for (let i = 0; i < 5; i++) await appendAudit(t, { at: T0 + i * 40 * day, actor: "a", action: "step", target: String(i) });
    const removed = await enforceRetention(t, { now: T0 + 200 * day, days: 90 });
    expect(removed).toBe(3); // entries at day 0, 40, 80 are older than 110..200
    const left = await readAudit(t);
    expect(left.map((e) => e.target)).toEqual(["3", "4"]);
    expect(await verifyAudit(t)).toEqual({ ok: true, entries: 2 });
    await appendAudit(t, { at: T0 + 201 * day, actor: "a", action: "more", target: "5" });
    expect(await verifyAudit(t)).toEqual({ ok: true, entries: 3 });
  });

  it("one account's log is invisible to another", async () => {
    const s = memoryStore();
    await appendAudit(s.tenant("acme"), { at: T0, actor: "a", action: "x", target: "y" });
    expect(await readAudit(s.tenant("beta"))).toEqual([]);
  });

  it("keeps one year by default", async () => {
    expect(DEFAULT_RETENTION_DAYS).toBe(365);
    const t = fresh();
    await appendAudit(t, { at: T0, actor: "a", action: "old", target: "1" });
    await appendAudit(t, { at: T0 + 300 * day, actor: "a", action: "recent", target: "2" });
    expect(await enforceRetention(t, { now: T0 + 400 * day })).toBe(1);
    expect((await readAudit(t)).map((e) => e.action)).toEqual(["recent"]);
  });
});
