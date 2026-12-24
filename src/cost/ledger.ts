import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { runRecordSchema } from "../fleet/metrics";

/**
 * What each agent run cost: tokens, minutes, gate runs, and whether it ended green. One line per run, appended, never edited.
 * Builds on the board's run record, adding which slice, which target and what kind of work it was, so cost can be read per
 * converted screen. A failed run is kept: its tokens are part of what the green ones cost.
 */
export const costRecordSchema = runRecordSchema.extend({
  slice: z.string().min(1),
  target: z.enum(["typescript", "kotlin"]),
  kind: z.enum(["screen", "delta", "crash", "inputs", "other"]),
  /** False when the tool does not report its usage: tokens is then 0 and the run is left out of token averages. */
  tokensKnown: z.boolean().default(true),
  harness: z.string().optional(),
});
export type CostRecord = z.input<typeof costRecordSchema>;

export function appendCost(file: string, r: CostRecord): void {
  const rec = costRecordSchema.parse(r);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(rec) + "\n");
}

export function readCosts(file: string): CostRecord[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => costRecordSchema.parse(JSON.parse(l)));
}

export type CostRow = { slice: string; target: string; kind: string; runs: number; green: number; tokens: number; minutes: number; attempts: number; tokensPerGreen: number | null };

const row = (slice: string, target: string, kind: string, rs: CostRecord[]): CostRow => {
  const green = rs.filter((r) => r.result === "green").length;
  const known = rs.filter((r) => r.tokensKnown !== false);
  const greenKnown = known.filter((r) => r.result === "green").length;
  const tokens = known.reduce((t, r) => t + r.tokens, 0);
  return { slice, target, kind, runs: rs.length, green, tokens, minutes: rs.reduce((t, r) => t + r.durationMs, 0) / 60_000, attempts: rs.reduce((t, r) => t + r.attempts, 0), tokensPerGreen: greenKnown ? Math.round(tokens / greenKnown) : null };
};

/** One row per slice, target and kind (in the order first seen), and a total for building screens. */
export function costReport(rs: CostRecord[]): { rows: CostRow[]; screens: CostRow } {
  const keys = [...new Set(rs.map((r) => `${r.slice}\t${r.target}\t${r.kind}`))];
  const rows = keys.map((k) => {
    const [slice, target, kind] = k.split("\t") as [string, string, string];
    return row(slice, target, kind, rs.filter((r) => r.slice === slice && r.target === target && r.kind === kind));
  });
  return { rows, screens: row("all", "all", "screen", rs.filter((r) => r.kind === "screen")) };
}

/** Tasks that ran but left no record. */
export const missingCosts = (tasks: string[], rs: CostRecord[]): string[] => tasks.filter((t) => !rs.some((r) => r.task === t));

import type { TenantStore } from "../store/store";
/** The same ledger kept in the account store, so one account never sees another's costs. Ids keep the order of writing. */
export async function appendCostTo(t: TenantStore, r: CostRecord): Promise<void> {
  const rec = costRecordSchema.parse(r);
  const n = (await t.list("costs")).length + 1;
  await t.put("costs", String(n).padStart(8, "0"), rec);
}
export async function readCostsFrom(t: TenantStore): Promise<CostRecord[]> {
  return (await t.list("costs")).map((r) => costRecordSchema.parse(r));
}
