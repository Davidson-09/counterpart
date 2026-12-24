import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendCost, costReport, missingCosts, readCosts, type CostRecord } from "../src/cost/ledger";

const dirs: string[] = [];
const file = () => { const d = mkdtempSync(path.join(os.tmpdir(), "cost-")); dirs.push(d); return path.join(d, "costs.jsonl"); };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const rec = (o: Partial<CostRecord>): CostRecord => ({ task: "t", slice: "s", target: "typescript", kind: "screen", worker: "w", startedAt: "2026-12-21T10:00:00Z", durationMs: 60_000, attempts: 1, tokens: 1000, toolUses: 5, result: "green", specsGreen: 3, humanEdits: 0, ...o });

describe("cost ledger", () => {
  it("appends and reads back records, and refuses one with no token count", () => {
    const f = file();
    appendCost(f, rec({ task: "a" }));
    appendCost(f, rec({ task: "b", tokens: 2500 }));
    expect(readCosts(f).map((r) => [r.task, r.tokens])).toEqual([["a", 1000], ["b", 2500]]);
    expect(() => appendCost(f, { ...rec({}), tokens: undefined } as never)).toThrow();
    expect(readCosts(f)).toHaveLength(2);
  });

  it("reads an empty or missing file as no records", () => {
    expect(readCosts(path.join(os.tmpdir(), "nope-costs.jsonl"))).toEqual([]);
    expect(existsSync(path.join(os.tmpdir(), "nope-costs.jsonl"))).toBe(false);
  });

  it("reports per slice, target and kind: screens, tokens, minutes, attempts, and tokens per green screen", () => {
    const r = costReport([
      rec({ task: "a", slice: "x", target: "typescript", tokens: 90_000, durationMs: 120_000, attempts: 2 }),
      rec({ task: "b", slice: "x", target: "typescript", tokens: 110_000, durationMs: 180_000, attempts: 1 }),
      rec({ task: "c", slice: "x", target: "kotlin", tokens: 80_000, durationMs: 60_000, attempts: 2 }),
      rec({ task: "d", slice: "x", target: "kotlin", kind: "crash", tokens: 60_000, durationMs: 30_000, attempts: 1 }),
      rec({ task: "e", slice: "x", target: "kotlin", result: "failed", tokens: 40_000 }),
    ]);
    expect(r.rows).toEqual([
      { slice: "x", target: "typescript", kind: "screen", runs: 2, green: 2, tokens: 200_000, minutes: 5, attempts: 3, tokensPerGreen: 100_000 },
      { slice: "x", target: "kotlin", kind: "screen", runs: 2, green: 1, tokens: 120_000, minutes: 2, attempts: 3, tokensPerGreen: 120_000 },
      { slice: "x", target: "kotlin", kind: "crash", runs: 1, green: 1, tokens: 60_000, minutes: 0.5, attempts: 1, tokensPerGreen: 60_000 },
    ]);
    expect(r.screens).toMatchObject({ runs: 4, green: 3, tokens: 320_000, tokensPerGreen: 106_667 });
  });

  it("counts a failed run's tokens against the cost of the greens (waste is cost)", () => {
    const r = costReport([rec({ task: "a", tokens: 100 }), rec({ task: "b", result: "failed", tokens: 300 })]);
    expect(r.screens.tokensPerGreen).toBe(400);
  });

  it("names the tasks that ran with no cost record, so a run cannot go unmeasured", () => {
    const records = [rec({ task: "a" })];
    expect(missingCosts(["a", "b", "c"], records)).toEqual(["b", "c"]);
    expect(missingCosts(["a"], records)).toEqual([]);
  });
});

import { memoryStore } from "../src/store/store";
import { appendCostTo, readCostsFrom } from "../src/cost/ledger";
describe("cost ledger on the account store", () => {
  it("keeps each account's costs apart", async () => {
    const s = memoryStore();
    await appendCostTo(s.tenant("acme"), rec({ task: "a" }));
    await appendCostTo(s.tenant("acme"), rec({ task: "b" }));
    await appendCostTo(s.tenant("beta"), rec({ task: "c" }));
    expect((await readCostsFrom(s.tenant("acme"))).map((r) => r.task)).toEqual(["a", "b"]);
    expect((await readCostsFrom(s.tenant("beta"))).map((r) => r.task)).toEqual(["c"]);
  });
});
