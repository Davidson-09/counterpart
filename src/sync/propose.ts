import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { specSchema, type Spec } from "../spec";
import { diffSnapshots, snapshotSpecs, type Change } from "./snapshot";

/**
 * Re-recorded specs wait in a folder of their own. The gates read only the approved folder, so a re-recording can never quietly
 * bless a regression: a spec changes only when a named person approves it, and the approval is logged.
 */
export type Proposal = { id: string; status: "new" | "changed" | "identical"; change: Extract<Change, { kind: "spec-changed" }> | null };

const read = (dir: string, id: string): Spec => specSchema.parse(JSON.parse(readFileSync(path.join(dir, `${id}.spec.json`), "utf8")));
const idsIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".spec.json")).map((f) => f.replace(/\.spec\.json$/, "")).sort() : []);

export function listProposals(currentDir: string, proposedDir: string): Proposal[] {
  const current = new Set(idsIn(currentDir));
  return idsIn(proposedDir).map((id) => {
    if (!current.has(id)) return { id, status: "new" as const, change: null };
    const change = diffSnapshots(snapshotSpecs([read(currentDir, id)]), snapshotSpecs([read(proposedDir, id)]))[0];
    // The visible and request parts match: only the recorded details differ, or nothing does.
    const identical = readFileSync(path.join(currentDir, `${id}.spec.json`), "utf8") === readFileSync(path.join(proposedDir, `${id}.spec.json`), "utf8");
    if (!change) return { id, status: identical ? ("identical" as const) : ("changed" as const), change: null };
    return { id, status: "changed" as const, change: change as Proposal["change"] };
  });
}

/** Move one proposed spec into the approved folder. Needs a name; writes who, when and what changed to the log. */
export function approveProposal(currentDir: string, proposedDir: string, id: string, by: string, logFile: string, now = new Date()): void {
  if (!by.trim()) throw new Error("Say who is approving: a spec change always needs a person.");
  const p = listProposals(currentDir, proposedDir).find((x) => x.id === id);
  if (!p) throw new Error(`no proposed spec "${id}"`);
  renameSync(path.join(proposedDir, `${id}.spec.json`), path.join(currentDir, `${id}.spec.json`));
  appendFileSync(logFile, JSON.stringify({ spec: id, approvedBy: by.trim(), at: now.toISOString(), status: p.status, change: p.change }) + "\n");
}

export function rejectProposal(proposedDir: string, id: string): void {
  rmSync(path.join(proposedDir, `${id}.spec.json`), { force: true });
}
