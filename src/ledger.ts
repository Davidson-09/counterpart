import type { Diff } from "./differ";

/**
 * The divergence ledger (tier 4). A place to record that web and mobile differ ON PURPOSE, who decided, and why.
 * Only an approved entry changes the result. A proposed entry is a question waiting for a human.
 */
export type LedgerEntry = {
  id: string;
  /** The spec this ruling applies to. */
  spec: string;
  /** The kind of diff it covers, e.g. "name" or "node-extra". */
  kind: string;
  /** Text the diff message must contain, so the ruling names one difference, not a whole category. */
  contains: string;
  reason: string;
  status: "proposed" | "approved";
  approvedBy?: string;
};

export type LedgerResult = {
  remaining: Diff[];
  suppressed: { entry: string; diff: Diff }[];
  /** Proposed entries: waiting for a decision. */
  pending: string[];
  /** Approved entries for this spec that matched nothing: the difference is gone, so remove the ruling. */
  stale: string[];
  /** Approved entries with no approver. They do not apply. */
  invalid: string[];
};

export function applyLedger(diffs: Diff[], entries: LedgerEntry[], spec: string): LedgerResult {
  const mine = entries.filter((e) => e.spec === spec);
  const out: LedgerResult = { remaining: [...diffs], suppressed: [], pending: [], stale: [], invalid: [] };
  for (const e of mine) {
    if (e.status === "proposed") {
      out.pending.push(e.id);
      continue;
    }
    if (!e.approvedBy) {
      out.invalid.push(e.id);
      continue;
    }
    const i = out.remaining.findIndex((d) => d.kind === e.kind && d.message.includes(e.contains));
    if (i < 0) {
      out.stale.push(e.id);
      continue;
    }
    out.suppressed.push({ entry: e.id, diff: out.remaining[i]! });
    out.remaining.splice(i, 1);
  }
  return out;
}
