import { appendFileSync, existsSync } from "node:fs";
import path from "node:path";
import { approveSlice, checkName } from "./approve";
import { readDecisions, type DecisionKind } from "./decision-log";

export { readDecisions };
export type { DecisionKind };
export type Decision = { slice: string; id: string; decision: DecisionKind; comment?: string };
export type DecisionResult = {
  built: string[]; skipped: string[];
  /** Specs the person wants changed: the comment says what, for the agent to act on. They stay waiting. */
  changes: { slice: string; id: string; comment: string }[];
  /** Comments left on specs that were built or skipped, for the agent to read. */
  notes: { slice: string; id: string; comment: string }[];
  problems: { slice: string; id: string; reason: string }[];
};

/**
 * Applies a person's decisions on proposed specs: build (approved under their name, as approveSlice does), skip (kept out, never
 * built), or change (stays waiting; the comment is a note for the agent). Every decision is appended to the slice's decisions.log with
 * the name and time. A blank name changes nothing at all.
 */
export function applyDecisions(o: { home: string; by: string; decisions: Decision[]; now?: Date }): DecisionResult {
  const by = checkName(o.by);
  const at = (o.now ?? new Date()).toISOString();
  const r: DecisionResult = { built: [], skipped: [], changes: [], notes: [], problems: [] };
  for (const d of o.decisions) {
    const comment = d.comment?.trim() || undefined;
    const bad = (reason: string) => r.problems.push({ slice: d.slice, id: d.id, reason });
    if (!["build", "skip", "change"].includes(d.decision)) { bad("the decision must be build, skip or change"); continue; }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(d.slice) || !existsSync(path.join(path.resolve(o.home), "slices", d.slice, "specs-proposed"))) { bad("no such slice"); continue; }
    if (!existsSync(path.join(path.resolve(o.home), "slices", d.slice, "specs-proposed", `${d.id}.spec.json`))) { bad("no proposed spec with that id"); continue; }
    if (d.decision === "change" && !comment) { bad("a change needs a comment saying what to change"); continue; }
    if (d.decision === "build") {
      const a = approveSlice({ home: o.home, slice: d.slice, by, ids: [d.id], now: o.now ?? new Date(at) });
      r.built.push(`${d.slice}/${d.id}`); void a;
    } else if (d.decision === "skip") r.skipped.push(`${d.slice}/${d.id}`);
    else r.changes.push({ slice: d.slice, id: d.id, comment: comment! });
    if (comment && d.decision !== "change") r.notes.push({ slice: d.slice, id: d.id, comment });
    appendFileSync(path.join(path.resolve(o.home), "slices", d.slice, "decisions.log"), JSON.stringify({ id: d.id, decision: d.decision, ...(comment ? { comment } : {}), by, at }) + "\n");
  }
  return r;
}

/** Reads what the review page sends: { by, decisions: [{ slice, id, decision, comment? }], general? }. Tolerates text or a code fence around it. */
export function parseDecisionInput(text: string): { by: string; decisions: Decision[]; general?: string } {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  let j: { by?: unknown; decisions?: unknown; general?: unknown };
  try { j = JSON.parse(a >= 0 && b > a ? text.slice(a, b + 1) : text); } catch { throw new Error("That is not valid JSON. Paste exactly what the review page sent."); }
  if (typeof j.by !== "string" || !j.by.trim()) throw new Error("The answers need the approver's name (\"by\").");
  if (!Array.isArray(j.decisions)) throw new Error("The answers need a list called \"decisions\".");
  const decisions = j.decisions.map((d: Record<string, unknown>) => {
    if (typeof d?.slice !== "string" || typeof d?.id !== "string" || typeof d?.decision !== "string") throw new Error("Every decision needs a slice, id and decision.");
    return { slice: d.slice, id: d.id, decision: d.decision as DecisionKind, ...(typeof d.comment === "string" && d.comment.trim() ? { comment: d.comment } : {}) };
  });
  return { by: j.by, decisions, ...(typeof j.general === "string" && j.general.trim() ? { general: j.general } : {}) };
}
