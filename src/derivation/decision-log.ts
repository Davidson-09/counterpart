import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type DecisionKind = "build" | "skip" | "change";
export type LoggedDecision = { id: string; decision: DecisionKind; comment?: string; by: string; at: string };

/** The latest decision for each spec in a slice (someone may change their mind; the last line wins). Reads <home>/slices/<slice>/decisions.log. */
export function readDecisions(home: string, slice: string): Record<string, LoggedDecision> {
  const f = path.join(path.resolve(home), "slices", slice, "decisions.log");
  const out: Record<string, LoggedDecision> = {};
  if (!existsSync(f)) return out;
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { const d = JSON.parse(line) as LoggedDecision; if (d.id && d.decision) out[d.id] = d; } catch { /* a damaged line is skipped */ }
  }
  return out;
}
