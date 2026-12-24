import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { runGates, type GateReport } from "./gates/run";
import { specSchema, type Spec } from "./spec";
import { startContractStub as builtinStub, type ContractStub } from "./stub/contract-stub";
import type { LedgerEntry } from "./ledger";

const sliceSchema = z.object({
  name: z.string(),
  fixtures: z.string(),
  contract: z.string(),
  /** A module exporting startContractStub(fixtures). Omitted for Slice A, which uses the built-in one. */
  contractStub: z.string().optional(),
  checkpointsDir: z.string(),
  /** Where the Kotlin screens live. Default: the checkpoints folder with "-kotlin" added. */
  kotlinCheckpointsDir: z.string().optional(),
  /** Where the Swift screens live. Default: the checkpoints folder with "-swift" added. */
  swiftCheckpointsDir: z.string().optional(),
  specsDir: z.string(),
  start: z.array(z.string()),
  tokensCss: z.string().default(".work/web-ref/app/globals.css"),
  knownFailures: z.string().optional(),
  ledger: z.string().optional(),
});
export type SliceConfig = z.infer<typeof sliceSchema>;

const SLICE_A: SliceConfig = {
  name: "slice-a",
  fixtures: "phase0/fixtures/slice-a.json",
  contract: "phase0/contract/slice-a.openapi.json",
  checkpointsDir: "phase0/checkpoints",
  kotlinCheckpointsDir: "phase0/checkpoints-kotlin",
  swiftCheckpointsDir: "phase0/checkpoints-swift",
  specsDir: "phase0/specs",
  start: ["/appraisals", "/AppraiseYourSupervisor"],
  tokensCss: ".work/web-ref/app/globals.css",
  knownFailures: "phase0/known-failures.json",
};

/** Where a slice's files live: Phase 0 and Phase 1 slices on the dogfood app, Phase 4 slices on a stranger app. */
export function sliceDir(name: string): string {
  if (name === "slice-a") return "phase0";
  // A converted project's slice: "<project>/<slice>", kept under generated/ inside the working copy the agent writes in.
  if (name.includes("/")) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) throw new Error(`"${name}" is not a slice name: use project/slice with letters, digits, - and _.`);
    return `generated/${name}`;
  }
  if (!existsSync(`phase1/${name}`) && existsSync(`phase4/${name}`)) return `phase4/${name}`;
  if (!existsSync(`phase1/${name}`) && existsSync(`phase7/${name}`)) return `phase7/${name}`;
  return `phase1/${name}`;
}

export function loadSlice(name: string): SliceConfig {
  if (name === "slice-a") return SLICE_A;
  const file = `${sliceDir(name)}/slice.json`;
  if (!existsSync(file)) throw new Error(`no such slice: expected ${file}`);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e) { throw new Error(`${file} is not valid JSON: ${(e as Error).message}`); }
  const parsed = sliceSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`${file} is not a valid slice file: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(top)"} ${i.message}`).join("; ")}`);
  const c = parsed.data;
  return { ...c, kotlinCheckpointsDir: c.kotlinCheckpointsDir ?? `${c.checkpointsDir}-kotlin`, swiftCheckpointsDir: c.swiftCheckpointsDir ?? `${c.checkpointsDir}-swift` };
}

export function loadSpecs(dir: string): Spec[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".spec.json"))
    .sort()
    .map((f) => specSchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8"))));
}

const subdirs = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => path.join(dir, d.name))
        .sort()
    : [];

let counter = 0;

/**
 * Build the slice's rig from its checkpoints and run every gate. With `ratchet: false` (what an agent uses mid-build)
 * the specs that are red right now are treated as expected, so only compile, lint and ledger problems fail the run.
 */
export async function runSlice(name: string, opts: { ratchet?: boolean; target?: "typescript" | "kotlin" | "swift" } = {}): Promise<{ report: GateReport; config: SliceConfig }> {
  const config = loadSlice(name);
  const fixtures = JSON.parse(readFileSync(config.fixtures, "utf8"));
  let stub: ContractStub;
  if (config.contractStub) {
    const mod = await import(/* @vite-ignore */ pathToFileURL(path.resolve(config.contractStub)).href);
    stub = await mod.startContractStub(fixtures);
  } else {
    stub = await builtinStub(fixtures);
  }
  const rigDir = path.resolve(`.work/gates/${name}-${process.pid}-${++counter}`);
  mkdirSync(rigDir, { recursive: true });
  try {
    const specs = loadSpecs(config.specsDir);
    const known: string[] = config.knownFailures && existsSync(config.knownFailures) ? JSON.parse(readFileSync(config.knownFailures, "utf8")).known_failure : [];
    const ledger: LedgerEntry[] = config.ledger && existsSync(config.ledger) ? JSON.parse(readFileSync(config.ledger, "utf8")).entries : [];
    const first = await runGates({ rigDir, overlays: subdirs(opts.target === "kotlin" ? config.kotlinCheckpointsDir! : opts.target === "swift" ? config.swiftCheckpointsDir! : config.checkpointsDir), target: opts.target, contractPath: config.contract, tokensCssPath: config.tokensCss, specs, stub, knownFailures: known, ledger });
    if (opts.ratchet !== false) return { report: first, config };
    const ratchetOff = { ...first, ratchet: [], ok: first.typecheck.length === 0 && first.lint.length === 0 && first.ledger.stale.length === 0 && first.ledger.invalid.length === 0 };
    return { report: ratchetOff, config };
  } finally {
    await stub.stop();
    rmSync(rigDir, { recursive: true, force: true });
  }
}

/** What an agent reads between attempts: how many specs are green, and the first differences of each red one. */
export function formatReport(r: GateReport, maxDiffs = 6): string {
  const green = r.specs.filter((s) => s.green).length;
  const out = [`${green} of ${r.specs.length} specs green. Gates: ${r.ok ? "clean" : "NOT clean"}.`];
  if (r.typecheck.length) out.push("", "DOES NOT COMPILE:", ...r.typecheck.slice(0, 12).map((e) => `  ${e}`));
  if (r.lint.length) out.push("", "ARCHITECTURE RULES BROKEN:", ...r.lint.map((v) => `  ${v.file}:${v.line} [${v.rule}] ${v.text}`));
  for (const s of r.specs.filter((x) => !x.green)) {
    out.push("", `RED  ${s.id}  (${s.diffs.length} differences)`);
    for (const d of s.diffs.slice(0, maxDiffs)) out.push(`  step ${d.step ?? "-"} [${d.tier} ${d.kind}] ${d.message}`);
    if (s.diffs.length > maxDiffs) out.push(`  … ${s.diffs.length - maxDiffs} more`);
  }
  if (r.ratchet.length) out.push("", "RATCHET:", ...r.ratchet.map((p) => `  ${p.id}: ${p.kind}`));
  if (r.ledger.pending.length) out.push("", `Differences waiting for a human ruling: ${r.ledger.pending.join(", ")}`);
  if (r.ledger.stale.length) out.push("", `Stale rulings (remove): ${r.ledger.stale.join(", ")}`);
  return out.join("\n") + "\n";
}
