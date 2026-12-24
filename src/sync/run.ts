import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PlanTask } from "../planner/plan";
import { specSchema, type Spec, type StepDef } from "../spec";
import { planDelta } from "./delta";
import { driftReport, type DriftReport, type ScreenRef } from "./drift";
import { listProposals } from "./propose";
import { diffSnapshots, snapshotWeb, type Change } from "./snapshot";

export type SyncJourney = { id: string; as: string; steps: StepDef[] };
export type SyncInput = {
  slice: string;
  /** The slice's folder: reports and tasks are written under `<dir>/sync/`. */
  dir: string;
  beforeRoot: string;
  afterRoot: string;
  specsDir: string;
  proposedDir: string;
  journeys: SyncJourney[];
  screens: ScreenRef[];
  targets: ("typescript" | "kotlin")[];
  webRoot: string;
  /** Record these journeys against the changed web app and write their specs into `outDir`. */
  record: ((journeys: SyncJourney[], outDir: string) => Promise<void | { failed: { id: string; error: string }[] }>) | null;
  /** How many times each journey is recorded; the proposal keeps only what all recordings agree on. Default 2. */
  repeat?: number;
  /** Recording only some of the slice's journeys: keep the proposals of the others. */
  partial?: boolean;
  /** Limit the web comparison to these routes (default: every route). */
  routes?: string[];
};
export type SyncResult = { changes: Change[]; report: DriftReport; tasks: PlanTask[]; timings: { snapshotMs: number; recordMs: number; totalMs: number } };

const loadAll = (dir: string): Spec[] => readdirSync(dir).filter((f) => f.endsWith(".spec.json")).sort().map((f) => specSchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8"))));

/**
 * One pass: compare the web before and after, record every journey again into the proposed folder (a new button leaves no trace
 * in server code, so only recording finds it), compare the recordings with the approved specs, say what the phone owes, and plan the work.
 * Nothing approved is changed.
 */
export async function runSync(i: SyncInput): Promise<SyncResult> {
  const t0 = Date.now();
  const opts = i.routes ? { routes: i.routes } : {};
  const structural = diffSnapshots(snapshotWeb(i.beforeRoot, opts), snapshotWeb(i.afterRoot, opts));
  const t1 = Date.now();

  // `record: null` reuses what is already in the proposed folder (a second look at the same recording).
  let broken: Change[] = [];
  let unstable: Change[] = [];
  if (i.record) {
    // A partial run (some journeys only) keeps the other proposals.
    if (i.partial) for (const j of i.journeys) rmSync(path.join(i.proposedDir, `${j.id}.spec.json`), { force: true });
    else rmSync(i.proposedDir, { recursive: true, force: true });
    const passes = Math.max(1, i.repeat ?? 2);
    const failed = new Map<string, string>();
    const extra: string[] = [];
    for (let k = 0; k < passes; k++) {
      const dir = k === 0 ? i.proposedDir : `${i.proposedDir}-pass${k + 1}`;
      if (k > 0) extra.push(dir);
      const r = await i.record(i.journeys, dir);
      for (const f of r?.failed ?? []) failed.set(f.id, f.error.split("\n")[0]!);
    }
    broken = [...failed].map(([spec, error]) => ({ kind: "journey-broken" as const, spec, error }));
    // Keep a journey only if every recording of it matches the first; otherwise it is unstable and is not proposed.
    const same = (a: string, b: string) => {
      const x = JSON.parse(readFileSync(a, "utf8"));
      const y = JSON.parse(readFileSync(b, "utf8"));
      return JSON.stringify([x.when, x.then, x.dynamic]) === JSON.stringify([y.when, y.then, y.dynamic]);
    };
    for (const j of i.journeys) {
      const first = path.join(i.proposedDir, `${j.id}.spec.json`);
      if (failed.has(j.id) || !existsSync(first)) continue;
      const others = extra.map((d) => path.join(d, `${j.id}.spec.json`));
      if (others.some((o) => !existsSync(o) || !same(first, o))) {
        rmSync(first, { force: true });
        unstable.push({ kind: "journey-unstable", spec: j.id });
      }
    }
    for (const d of extra) rmSync(d, { recursive: true, force: true });
  }
  const t2 = Date.now();

  const specChanges = listProposals(i.specsDir, i.proposedDir)
    .flatMap((p) => (p.change ? [p.change] : []));
  const changes: Change[] = [...structural, ...broken, ...unstable, ...specChanges];
  const specs = loadAll(i.specsDir);
  const report = driftReport(changes, { specs, screens: i.screens });
  const tasks = planDelta(report.items, { slice: i.slice, dir: i.dir, webRoot: i.webRoot, targets: i.targets });

  const out = path.join(i.dir, "sync");
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "drift.txt"), report.text + "\n");
  writeFileSync(path.join(out, "drift.json"), JSON.stringify({ changes, items: report.items }, null, 2) + "\n");
  writeFileSync(path.join(out, "tasks-delta.json"), JSON.stringify(tasks, null, 2) + "\n");
  return { changes, report, tasks, timings: { snapshotMs: t1 - t0, recordMs: t2 - t1, totalMs: Date.now() - t0 } };
}
