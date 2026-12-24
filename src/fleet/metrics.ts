import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export const runRecordSchema = z.object({
  task: z.string(),
  worker: z.string(),
  startedAt: z.string(),
  durationMs: z.number().nonnegative(),
  /** How many times the agent ran the gates before it stopped. */
  attempts: z.number().int().nonnegative(),
  tokens: z.number().nonnegative(),
  toolUses: z.number().int().nonnegative(),
  result: z.enum(["green", "escalated", "failed"]),
  specsGreen: z.number().int().nonnegative(),
  /** Edits a human made to the agent's code before merge. The Phase 1 exit needs this to be zero. */
  humanEdits: z.number().int().nonnegative(),
  notes: z.string().optional(),
});
export type RunRecord = z.infer<typeof runRecordSchema>;

export function recordRun(file: string, r: RunRecord): void {
  const rec = runRecordSchema.parse(r);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(rec) + "\n");
}

export function readRuns(file: string): RunRecord[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => runRecordSchema.parse(JSON.parse(l)));
}

export function summarizeRuns(rs: RunRecord[]) {
  const green = rs.filter((r) => r.result === "green").length;
  const tokens = rs.reduce((t, r) => t + r.tokens, 0);
  return {
    runs: rs.length,
    green,
    escalated: rs.filter((r) => r.result === "escalated").length,
    failed: rs.filter((r) => r.result === "failed").length,
    attempts: rs.reduce((t, r) => t + r.attempts, 0),
    tokens,
    minutes: rs.reduce((t, r) => t + r.durationMs, 0) / 60_000,
    humanEdits: rs.reduce((t, r) => t + r.humanEdits, 0),
    tokensPerGreen: green ? Math.round(tokens / green) : null,
  };
}
