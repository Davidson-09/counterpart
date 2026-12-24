import { describe, it, expect, afterEach } from "vitest";
import { memoryStore } from "../src/store/store";
import { openBoard } from "../src/fleet/board";
import { appendAudit } from "../src/audit/audit";
import { appendCostTo } from "../src/cost/ledger";
import { auditedBoard } from "../src/audit/board";
import { computeAlerts, startMonitor, type Monitor } from "../src/monitor/monitor";

const T = Date.parse("2026-12-22T10:00:00Z");
const min = 60_000;
const entry = (at: number, actor: string, action: string, target: string) => ({ at, actor, action, target, seq: 0, id: "", prev: "", hash: "" });

describe("alerts", () => {
  const base = { now: T + 5 * min, chain: { ok: true as const, entries: 3 }, tasks: [], spentTokens: 0, limits: { maxClaimMinutes: 30, alertTokens: 1000 } };

  it("says nothing when all is well", () => {
    expect(computeAlerts({ ...base, audit: [entry(T, "w1", "task.claim", "t1")] })).toEqual([]);
  });

  it("raises one alert for each stray edit, blocked host and flagged page, with plain wording", () => {
    const a = computeAlerts({ ...base, audit: [entry(T, "w1", "sandbox.rejected-stray-edit", "run"), entry(T, "w1", "sandbox.egress-blocked", "evil.example"), entry(T, "w1", "sandbox.untrusted-flagged", "page /x")] });
    expect(a.map((x) => x.kind).sort()).toEqual(["blocked-host", "flagged-text", "stray-edit"]);
    expect(a.find((x) => x.kind === "blocked-host")!.message).toMatch(/evil\.example/);
  });

  it("flags a broken audit chain as severe", () => {
    const a = computeAlerts({ ...base, chain: { ok: false, at: 2, why: "entry 2 was changed after it was written" }, audit: [] });
    expect(a[0]).toMatchObject({ kind: "audit-chain", severity: "severe" });
  });

  it("flags a task held longer than the limit, but not one that was finished or given back", () => {
    const audit = [entry(T - 40 * min, "w1", "task.claim", "slow"), entry(T - 40 * min, "w2", "task.claim", "done"), entry(T - 35 * min, "w2", "task.complete", "done")];
    const a = computeAlerts({ ...base, audit });
    expect(a.map((x) => x.kind)).toEqual(["slow-task"]);
    expect(a[0]!.message).toMatch(/slow/);
  });

  it("flags a task taken again and again without finishing (a loop)", () => {
    const audit = [1, 2, 3, 4].flatMap((n) => [entry(T + n, "w1", "task.claim", "stuck"), entry(T + n, "w1", "task.release", "stuck")]);
    const a = computeAlerts({ ...base, audit });
    expect(a.map((x) => x.kind)).toEqual(["repeating-task"]);
    expect(a[0]).toMatchObject({ severity: "severe" });
    expect(a[0]!.message).toMatch(/stuck.*4 times/);
  });

  it("a task taken twice without finishing is a warning; once it finishes there is no alert", () => {
    const twice = [1, 2].flatMap((n) => [entry(T + n, "w1", "task.claim", "flaky"), entry(T + n, "w1", "task.release", "flaky")]);
    expect(computeAlerts({ ...base, audit: twice })[0]).toMatchObject({ kind: "repeating-task", severity: "warning" });
    expect(computeAlerts({ ...base, audit: [...twice, entry(T + 3, "w1", "task.claim", "flaky"), entry(T + 4, "w1", "task.complete", "flaky")] })).toEqual([]);
  });

  it("raises a spend alert once tokens pass the alert level (it never stops anything)", () => {
    const a = computeAlerts({ ...base, spentTokens: 1500, audit: [] });
    expect(a.map((x) => x.kind)).toEqual(["spend"]);
    expect(a[0]!.message).toMatch(/alert level/); expect(a[0]!.message).not.toMatch(/limit/i);
  });
});

describe("monitor server", () => {
  let m: Monitor | undefined;
  afterEach(async () => { await m?.close(); m = undefined; });

  it("serves a live page and the factory's state as JSON, and a stop button that sets a flag", async () => {
    const store = memoryStore().tenant("acme");
    const board = auditedBoard(await openBoard({ tenant: "acme" }), store, "run");
    await board.enqueue({ id: "t1", title: "Build general", paths: ["a.ts"] });
    await board.next({ worker: "w1", leaseMs: 60_000, now: new Date() });
    await appendCostTo(store, { task: "x", slice: "s", target: "typescript", kind: "screen", worker: "w", startedAt: "2026-12-22T00:00:00Z", durationMs: 1000, attempts: 1, tokens: 5000, toolUses: 1, result: "green", specsGreen: 1, humanEdits: 0 });
    await appendAudit(store, { at: Date.now(), actor: "w1", action: "sandbox.egress-blocked", target: "evil.example" });
    m = await startMonitor({ board: board as never, tenant: store, port: 0, limits: { maxClaimMinutes: 30, alertTokens: 1_000_000 } });
    const html = await (await fetch(m.url)).text();
    expect(html).toMatch(/<title>Counterpart/);
    expect(html).toMatch(/\/state/);
    const s = (await (await fetch(`${m.url}/state`)).json()) as any;
    expect(s.tasks.map((t: any) => `${t.id}:${t.state}:${t.worker}`)).toEqual(["t1:claimed:w1"]);
    expect(s.chain.ok).toBe(true);
    expect(s.audit.at(-1).action).toBe("sandbox.egress-blocked");
    expect(s.spentTokens).toBe(5000);
    expect(s.alerts.map((a: any) => a.kind)).toContain("blocked-host");
    expect(m.stopRequested()).toBe(false);
    const r = await fetch(`${m.url}/stop`, { method: "POST" });
    expect(r.status).toBe(200);
    expect(m.stopRequested()).toBe(true);
  });

  it("counts only spend since this run started when asked", async () => {
    const store = memoryStore().tenant("acme");
    const rec = (task: string, startedAt: string, tokens: number) => appendCostTo(store, { task, slice: "s", target: "typescript", kind: "screen", worker: "w", startedAt, durationMs: 1, attempts: 1, tokens, toolUses: 1, result: "green", specsGreen: 1, humanEdits: 0 });
    await rec("old", "2026-12-01T00:00:00Z", 1000);
    await rec("new", new Date(Date.now() + 1000).toISOString(), 250);
    m = await startMonitor({ board: await openBoard({ tenant: "acme" }), tenant: store, port: 0, limits: { maxClaimMinutes: 30, alertTokens: 1e6 }, since: Date.now() });
    expect(((await (await fetch(`${m.url}/state`)).json()) as any).spentTokens).toBe(250);
  });

  it("only listens on this machine and refuses a stop from another page's form post", async () => {
    const store = memoryStore().tenant("acme");
    const board = await openBoard({ tenant: "acme" });
    m = await startMonitor({ board, tenant: store, port: 0, limits: { maxClaimMinutes: 30, alertTokens: 1 } });
    expect(m.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    const r = await fetch(`${m.url}/stop`, { method: "POST", headers: { origin: "http://evil.example" } });
    expect(r.status).toBe(403);
    expect(m.stopRequested()).toBe(false);
  });

  it("refuses a request whose Host is not this machine (DNS rebinding)", async () => {
    const store = memoryStore().tenant("acme");
    m = await startMonitor({ board: await openBoard({ tenant: "acme" }), tenant: store, port: 0, limits: { maxClaimMinutes: 30, alertTokens: 1 } });
    const { default: http } = await import("node:http");
    const code = await new Promise<number>((res) => http.get({ host: "127.0.0.1", port: new URL(m!.url).port, path: "/state", headers: { host: "evil.example" } }, (x) => { res(x.statusCode ?? 0); x.resume(); }));
    expect(code).toBe(403);
  });
});
