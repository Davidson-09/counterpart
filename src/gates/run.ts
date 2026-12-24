import { cpSync } from "node:fs";
import path from "node:path";
import { diffTraces, type Diff } from "../differ";
import { loadRig, observeOnMobile } from "../mobile/observe";
import { scaffoldRig } from "../rig/scaffold";
import { generateRegistry } from "../rig/registry";
import type { Spec } from "../spec";
import type { ContractStub } from "../stub/contract-stub";
import { MASK } from "../journey";
import { lintScreens, type Violation } from "./lint";
import { applyLedger, type LedgerEntry } from "../ledger";
import { ratchet, type RatchetProblem } from "./ratchet";
import { typecheckRig } from "./typecheck";
import { lintKotlinScreens } from "./lint-kotlin";
import { lintSwiftScreens } from "./lint-swift";
import { buildSwiftRig, observeOnSwift } from "../swift/rig";
import { ScreenCrash } from "../mobile/crash";
import { buildKotlinRig, observeOnKotlin } from "../kotlin/rig";
import type { Trace } from "../trace";

export type GateReport = {
  typecheck: string[];
  lint: Violation[];
  specs: { id: string; green: boolean; diffs: Diff[] }[];
  ratchet: RatchetProblem[];
  /** What the divergence ledger did. Empty when no ledger was given. */
  ledger: { suppressed: string[]; pending: string[]; stale: string[]; invalid: string[] };
  /** Every gate is clean: compiles, lints, ratchet holds, no stale or invalid ledger entries. */
  ok: boolean;
};

export type GateInput = {
  rigDir: string;
  /** Directories of files to lay over the fresh rig, in order. Each is one checkpoint's output. */
  overlays: string[];
  contractPath: string;
  tokensCssPath: string;
  specs: Spec[];
  stub: ContractStub;
  knownFailures: string[];
  /** Recorded human rulings about deliberate differences between web and mobile. */
  ledger?: LedgerEntry[];
  /** Stop replaying after the first red spec. For callers that only need to know whether anything is red (the mutation gate),
   * so a broken screen does not make every remaining spec wait out its timeout. The report then lists specs only up to that one. */
  stopAtFirstFailure?: boolean;
  /** Which app the screens are for. Default: the TypeScript rig. */
  target?: "typescript" | "kotlin" | "swift";
};

/** Build a rig from scratch, apply checkpoints, and run every gate. */
export async function runGates(i: GateInput): Promise<GateReport> {
  let typecheck: string[];
  let lint: Violation[];
  let observe: (spec: Spec) => Promise<Trace>;
  if (i.target === "kotlin") {
    const rig = await buildKotlinRig(i.rigDir, i.contractPath, i.overlays);
    typecheck = rig.errors;
    lint = lintKotlinScreens(i.rigDir);
    observe = (spec) => observeOnKotlin(rig, spec, i.stub);
  } else if (i.target === "swift") {
    const rig = await buildSwiftRig(i.rigDir, i.contractPath, i.overlays);
    typecheck = rig.errors;
    lint = lintSwiftScreens(i.rigDir);
    observe = (spec) => observeOnSwift(rig, spec, i.stub);
  } else {
    scaffoldRig(i.rigDir, { contractPath: i.contractPath, tokensCssPath: i.tokensCssPath, name: "appraisals-rn" });
    for (const o of i.overlays) cpSync(path.resolve(o), i.rigDir, { recursive: true });
    generateRegistry(i.rigDir);
    typecheck = typecheckRig(i.rigDir);
    lint = lintScreens(i.rigDir);
    observe = async (spec) => observeOnMobile(await loadRig(i.rigDir), spec, i.stub);
  }
  const specs: GateReport["specs"] = [];
  const ledger = { suppressed: [] as string[], pending: [] as string[], stale: [] as string[], invalid: [] as string[] };
  if (typecheck.length === 0) {
    for (const spec of i.specs) {
      i.stub.reset();
      let trace: Trace;
      try {
        trace = await observe(spec);
      } catch (e) {
        if (!(e instanceof ScreenCrash)) throw e;
        // The screen's own code threw: the spec is red, and the message says where.
        specs.push({ id: spec.id, green: false, diffs: [{ tier: "T1", kind: "crash", step: e.step, message: `The screen crashed on step ${e.step} (${e.action}): ${e.message}` }] });
        if (i.stopAtFirstFailure) break;
        continue;
      }
      const all = diffTraces(spec.then, trace, { mask: MASK });
      const l = applyLedger(all, i.ledger ?? [], spec.id);
      ledger.suppressed.push(...l.suppressed.map((s) => s.entry));
      ledger.pending.push(...l.pending);
      ledger.stale.push(...l.stale);
      ledger.invalid.push(...l.invalid);
      specs.push({ id: spec.id, green: l.remaining.length === 0, diffs: l.remaining });
      if (i.stopAtFirstFailure && l.remaining.length > 0) break;
    }
  }
  const problems = ratchet(specs, i.knownFailures);
  const ok = typecheck.length === 0 && lint.length === 0 && problems.length === 0 && ledger.stale.length === 0 && ledger.invalid.length === 0;
  return { typecheck, lint, specs, ratchet: problems, ledger, ok };
}
