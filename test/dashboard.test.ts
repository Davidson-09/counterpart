import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectDashboard, renderDashboard } from "../src/dashboard/dashboard";
import { appendCost } from "../src/cost/ledger";
import { listProposals } from "../src/sync/propose";

const dirs: string[] = [];
const root = () => { const d = mkdtempSync(path.join(os.tmpdir(), "dash-")); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const spec = (id: string, extra: object = {}) => JSON.stringify({ version: 1, id, given: { fixture: "f", now: "2026-06-15T10:00:00.000Z", as: "tok" }, when: [{ do: { kind: "open", route: "/x" } }], then: { version: 1, id, steps: [] }, dynamic: [], ...extra });
function make(): string {
  const r = root();
  const s = path.join(r, "phase1/demo");
  mkdirSync(path.join(s, "specs"), { recursive: true });
  mkdirSync(path.join(s, "specs-proposed"), { recursive: true });
  mkdirSync(path.join(s, "pending-specs"), { recursive: true });
  writeFileSync(path.join(s, "slice.json"), JSON.stringify({ name: "demo", specsDir: path.join(s, "specs") }));
  for (const f of ["a.open.1", "a.open.2", "a.form-valid.1", "b.form-edge.1"]) writeFileSync(path.join(s, "specs", `${f}.spec.json`), spec(f));
  writeFileSync(path.join(s, "specs-proposed", "a.open.1.spec.json"), spec("a.open.1", { dynamic: ["changed"] }));
  writeFileSync(path.join(s, "specs-proposed", "a.new.1.spec.json"), spec("a.new.1"));
  writeFileSync(path.join(s, "pending-specs", "c.denied.1.spec.json"), spec("c.denied.1"));
  mkdirSync(path.join(r, "phase7"), { recursive: true });
  appendCost(path.join(r, "phase7/costs.jsonl"), { task: "t", slice: "demo", target: "kotlin", kind: "screen", worker: "w", startedAt: "2026-12-21T00:00:00Z", durationMs: 60000, attempts: 1, tokens: 90000, toolUses: 1, result: "green", specsGreen: 4, humanEdits: 0 });
  return r;
}

describe("dashboard", () => {
  it("collects specs by kind, parked specs, the review queue and cost from the real files", () => {
    const d = collectDashboard(make());
    const s = d.slices.find((x) => x.name === "demo")!;
    expect(s.specsByKind).toEqual({ open: 2, "form-valid": 1, "form-edge": 1 });
    expect(s.parked).toBe(1);
    expect(s.review.map((p) => `${p.id}:${p.status}`).sort()).toEqual(["a.new.1:new", "a.open.1:changed"]);
    expect(d.cost.screens.tokensPerGreen).toBe(90000);
  });

  it("the review queue matches what the sync tools themselves list", () => {
    const r = make();
    const d = collectDashboard(r);
    const direct = listProposals(path.join(r, "phase1/demo/specs"), path.join(r, "phase1/demo/specs-proposed")).filter((p) => p.status !== "identical");
    expect(d.slices.find((x) => x.name === "demo")!.review.map((p) => p.id).sort()).toEqual(direct.map((p) => p.id).sort());
  });

  it("renders one page that shows the numbers and escapes text from the files", () => {
    const d = collectDashboard(make());
    d.slices[0]!.name = "<script>alert(1)</script>";
    const html = renderDashboard(d, new Date("2026-12-21T12:00:00Z"));
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toMatch(/waiting for a name/i);
    expect(html).toContain("90,000");
  });
});
