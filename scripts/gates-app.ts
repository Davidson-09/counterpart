// Usage: tsx scripts/gates-app.ts <slice> [--specs specs-proposed] [--dir <slice folder>] [--manifest <manifest.json>] [--inputs-only] [--built-only] [--screens a,b,c]
// --inputs-only: for the wave that only writes the contract (no screens yet): checks the app starts with it and people can sign in.
// --built-only: while screens are written one task at a time, judge only the specs whose screen exists so far.
// --screens: the slice's own screens. A spec that opens or ends on any other screen is not judged here; it is left for the combined check.
// Runs the slice's gates against the real app (see src/target/app-gates.ts). The slice lives in phase7/<slice>/.
import { existsSync, readFileSync } from "node:fs";
import { manifestSchema } from "../src/target/manifest";
import { runAppGates } from "../src/target/app-gates";

const args = process.argv.slice(2);
const slice = args[0];
if (!slice) { console.error("usage: tsx scripts/gates-app.ts <slice> [--specs <folder>]"); process.exit(2); }
const flag = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const specsFolder = flag("--specs") ?? "specs";
const dir = flag("--dir") ?? `phase7/${slice}`;
const manifestFile = flag("--manifest") ?? "phase7/day0-saas/manifest.json";
if (!existsSync(manifestFile)) { console.error(`No manifest at ${manifestFile}. Press Start on the project with "write a manifest" ticked, or save one there.`); process.exit(2); }
if (!existsSync(`${dir}/${specsFolder}`)) { console.error(`No specs at ${dir}/${specsFolder} yet. Specs come from journeys a named person has approved (npx tsx scripts/approve-slice.ts); until then there is nothing to check this slice against.`); process.exit(2); }
const manifest = manifestSchema.parse(JSON.parse(readFileSync(manifestFile, "utf8")));
const report = await runAppGates({ manifest, slice, dir, contract: `${dir}/contract.openapi.json`, sessionFile: `${dir}/_session.ts`, checkpointsDir: `${dir}/checkpoints`, specsDir: `${dir}/${specsFolder}`, tokensCss: `${manifest.root}/app/globals.css`, rigDir: `.work/rig-${slice}`, inputsOnly: args.includes("--inputs-only"), builtOnly: args.includes("--built-only"), ownScreens: (flag("--screens") ?? "").split(",").filter(Boolean) });
console.log(`typecheck: ${report.typecheck.length ? report.typecheck.slice(0, 5).join("\n") : "clean"}`);
console.log(`lint: ${report.lint.length} problem(s)`);
const inputsOnly = args.includes("--inputs-only");
if (inputsOnly) { console.log(`inputs only: the app started with the contract and everyone signed in through the phone route. Gates: ${report.ok ? "clean" : "not clean"}.`); process.exit(report.ok ? 0 : 1); }
for (const s of report.specs) console.log(`${s.green ? "GREEN" : "RED  "} ${s.id}${s.green ? "" : `  (${s.diffs.length} differences; first: ${s.diffs[0]?.message ?? ""})`}`);
if (report.later.length) console.log(`Left for the combined check (they need another slice's screen): ${report.later.join(", ")}.`);
console.log(`${report.specs.filter((s) => s.green).length} of ${report.specs.length} specs green. Gates: ${report.ok ? "clean" : "not clean"}.`);
process.exit(report.specs.every((s) => s.green) && report.ok ? 0 : 1);
