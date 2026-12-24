import { describe, it, expect } from "vitest";
import { applyLedger, type LedgerEntry } from "../src/ledger";
import type { Diff } from "../src/differ";

const d = (kind: string, message: string, step = 0): Diff => ({ tier: "T1", kind, step, message }) as Diff;
const notFound = d("name", 'Accessible name differs on paragraph: web "JSON object requested, multiple (or no) rows returned", mobile "Appraisal not found.".');
const other = d("node-missing", 'Missing on mobile: button "Submit".');

const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: "not-found-text",
  spec: "appraisals.detail-not-found",
  kind: "name",
  contains: 'web "JSON object requested',
  reason: "The web shows a raw database error; mobile shows a plain sentence.",
  status: "approved",
  approvedBy: "owner",
  ...over,
});

describe("divergence ledger", () => {
  it("an approved ruling suppresses exactly the diff it names", () => {
    const r = applyLedger([notFound, other], [entry()], "appraisals.detail-not-found");
    expect(r.remaining).toEqual([other]);
    expect(r.suppressed).toEqual([{ entry: "not-found-text", diff: notFound }]);
  });
  it("a proposed ruling suppresses nothing and is reported as waiting for a decision", () => {
    const r = applyLedger([notFound], [entry({ status: "proposed", approvedBy: undefined })], "appraisals.detail-not-found");
    expect(r.remaining).toEqual([notFound]);
    expect(r.pending).toEqual(["not-found-text"]);
  });
  it("does not apply to another spec", () => {
    const r = applyLedger([notFound], [entry()], "appraisals.list");
    expect(r.remaining).toEqual([notFound]);
  });
  it("an approved ruling that no longer matches anything is stale", () => {
    const r = applyLedger([other], [entry()], "appraisals.detail-not-found");
    expect(r.stale).toEqual(["not-found-text"]);
  });
  it("a ruling is only valid when it says who approved it", () => {
    const r = applyLedger([notFound], [entry({ approvedBy: undefined })], "appraisals.detail-not-found");
    expect(r.remaining).toEqual([notFound]);
    expect(r.invalid).toEqual(["not-found-text"]);
  });
  it("one ruling covers one diff, not every diff of that kind", () => {
    const second = d("name", 'Accessible name differs on paragraph: web "JSON object requested, x", mobile "other".', 2);
    const r = applyLedger([notFound, second], [entry()], "appraisals.detail-not-found");
    expect(r.suppressed).toHaveLength(1);
    expect(r.remaining).toHaveLength(1);
  });
});
