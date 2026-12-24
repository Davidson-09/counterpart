import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Spec } from "../spec";
import type { ContractStub } from "../stub/contract-stub";
import { applyMutant, generateMutants } from "../mutate/mutators";
import { generateKotlinMutants } from "../mutate/mutators-kt";
import { runGates } from "./run";

// Node caches imported modules by path, so a folder that is reused would run an earlier mutant's code.
// Every mutant therefore gets a folder name that has never been used in this process.
let runCounter = 0;

export type MutationInput = {
  workDir: string;
  /** The screen file to mutate, as it sits in a checkpoint overlay (…/src/screens/x.ts). */
  file: string;
  overlays: string[];
  contractPath: string;
  tokensCssPath: string;
  specs: Spec[];
  stub: ContractStub;
  knownFailures: string[];
  /** At most this many mutants, spread evenly through the file. */
  max?: number;
  /** Minimum share of mutants that must be caught. */
  threshold?: number;
  /** Which app the screen belongs to. Default: the TypeScript rig. */
  target?: "typescript" | "kotlin";
};

export type Survivor = { operator: string; line: number; description: string };
export type MutationReport = {
  tested: number;
  killed: number;
  /** Mutants that did not compile. They prove nothing about the specs, so they are left out of the score. */
  invalid: number;
  survivors: Survivor[];
  score: number;
  pass: boolean;
};

/** Plant generated mistakes in one screen and see whether any gate notices. Survivors are listed for a human to read. */
export async function runMutationGate(i: MutationInput): Promise<MutationReport> {
  const source = readFileSync(i.file, "utf8");
  const all = i.target === "kotlin" ? generateKotlinMutants(source) : generateMutants(source, path.basename(i.file));
  const max = i.max ?? all.length;
  const picked = all.length <= max ? all : Array.from({ length: max }, (_, k) => all[Math.floor((k * all.length) / max)]!);
  const rel = i.file.slice(i.file.lastIndexOf("/src/") + 1); // src/screens/x.ts
  let killed = 0;
  let invalid = 0;
  const survivors: Survivor[] = [];

  for (const m of picked) {
    const dirName = `m${++runCounter}`;
    const overlay = mkdtempSync(path.join(os.tmpdir(), "mut-"));
    try {
      mkdirSync(path.dirname(path.join(overlay, rel)), { recursive: true });
      writeFileSync(path.join(overlay, rel), applyMutant(source, m));
      const r = await runGates({
        rigDir: path.join(i.workDir, dirName),
        overlays: [...i.overlays, overlay],
        contractPath: i.contractPath,
        tokensCssPath: i.tokensCssPath,
        specs: i.specs,
        stub: i.stub,
        knownFailures: i.knownFailures,
        target: i.target,
        stopAtFirstFailure: true, // one red spec is enough to count the mutant as killed
      });
      if (r.typecheck.length) invalid++;
      else if (r.lint.length || r.specs.some((s) => !s.green)) killed++;
      else survivors.push({ operator: m.operator, line: m.line, description: m.description });
    } catch {
      killed++; // the mutant crashed the build or a screen: noticed
    } finally {
      rmSync(overlay, { recursive: true, force: true });
      rmSync(path.join(i.workDir, dirName), { recursive: true, force: true });
    }
  }
  const tested = killed + survivors.length;
  const score = tested === 0 ? 0 : killed / tested;
  return { tested, killed, invalid, survivors, score, pass: tested > 0 && score >= (i.threshold ?? 0.8) };
}
