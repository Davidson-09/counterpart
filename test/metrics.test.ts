import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { recordRun, readRuns, summarizeRuns, type RunRecord } from "../src/fleet/metrics";
import { parityChange, renderSummary } from "../src/fleet/summary";
import type { GateReport } from "../src/gates/run";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), "metrics-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (over: Partial<RunRecord> = {}): RunRecord => ({
  task: "leave-employee",
  worker: "alpha",
  startedAt: "2026-06-15T10:00:00Z",
  durationMs: 120_000,
  attempts: 2,
  tokens: 50_000,
  toolUses: 30,
  result: "green",
  specsGreen: 3,
  humanEdits: 0,
  ...over,
});

describe("run metrics", () => {
  it("appends and reads back records", () => {
    const f = path.join(dir, "runs.jsonl");
    recordRun(f, run());
    recordRun(f, run({ task: "leave-supervisor", attempts: 4 }));
    expect(readRuns(f).map((r) => r.task)).toEqual(["leave-employee", "leave-supervisor"]);
  });
  it("reads nothing from a file that does not exist yet", () => {
    expect(readRuns(path.join(dir, "none.jsonl"))).toEqual([]);
  });
  it("rejects a malformed record instead of storing it", () => {
    expect(() => recordRun(path.join(dir, "r.jsonl"), { task: "x" } as unknown as RunRecord)).toThrow();
  });
  it("summarizes cost, time and attempts, and counts human edits and failures", () => {
    const s = summarizeRuns([run(), run({ task: "b", attempts: 4, tokens: 70_000, durationMs: 60_000 }), run({ task: "c", result: "escalated", humanEdits: 2 })]);
    expect(s).toMatchObject({ runs: 3, green: 2, escalated: 1, failed: 0, attempts: 8, tokens: 170_000, humanEdits: 2 });
    expect(s.minutes).toBeCloseTo(5, 5);
    expect(s.tokensPerGreen).toBe(85_000);
  });
});

const report = (greens: Record<string, boolean>, over: Partial<GateReport> = {}): GateReport => ({
  typecheck: [],
  lint: [],
  specs: Object.entries(greens).map(([id, green]) => ({ id, green, diffs: [] })),
  ratchet: [],
  ledger: { suppressed: [], pending: [], stale: [], invalid: [] },
  ok: true,
  ...over,
});

describe("what a PR changes in parity", () => {
  it("names the specs that turned green, stayed red, and regressed", () => {
    const c = parityChange(report({ a: false, b: false, c: true, d: true }), report({ a: true, b: false, c: false, d: true }));
    expect(c).toEqual({ turnedGreen: ["a"], stillRed: ["b"], regressed: ["c"], newSpecs: [] });
  });
  it("lists specs that did not exist before", () => {
    expect(parityChange(report({ a: true }), report({ a: true, b: true })).newSpecs).toEqual(["b"]);
  });
  it("renders a short summary a reviewer can read, with the warnings first", () => {
    const md = renderSummary({
      title: "Leave: employee page",
      change: { turnedGreen: ["leave.list"], stillRed: [], regressed: ["appraisals.list"], newSpecs: [] },
      after: report({ "leave.list": true, "appraisals.list": false }, { ok: false, ledger: { suppressed: [], pending: ["x"], stale: [], invalid: [] } }),
      mutation: { score: 0.9, tested: 40, survivors: [{ operator: "string-literal", line: 12, description: 'text "A" → "A~"' }] },
      run: run(),
    });
    expect(md.indexOf("Regressed")).toBeLessThan(md.indexOf("Turned green"));
    expect(md).toContain("appraisals.list");
    expect(md).toContain("90%");
    expect(md).toContain("line 12");
    expect(md).toContain("waiting for a ruling");
    expect(md).toMatch(/human edits: 0/i);
  });
});
