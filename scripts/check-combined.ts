// Usage: tsx scripts/check-combined.ts <home>
// The combined check: every approved spec of every BUILT slice, judged together against the real app. This is where a journey that
// leaves one slice's screens for another's (a button that goes to the pricing page) is finally checked. Run it after the slices are built.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { manifestSchema } from "../src/target/manifest";
import { runCombinedGates } from "../src/target/combined";
import { readBuildState } from "../src/build/build";

const home = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !existsSync(path.join(home, "slices"))) { console.error("usage: tsx scripts/check-combined.ts <home>   (the folder that has slices/)"); process.exit(2); }
const built: { slice: string; dir: string; manifest: string }[] = [];
const skipped: string[] = [];
for (const slice of readdirSync(path.join(home, "slices")).sort()) {
  const st = readBuildState(home, slice);
  if (st?.state !== "green") { if (existsSync(path.join(home, "slices", slice, "specs"))) skipped.push(`${slice} (${st ? st.state : "not built"})`); continue; }
  const backed = JSON.parse(readFileSync(path.join(home, "slices", slice, "app-backed.json"), "utf8")) as { manifest: string };
  built.push({ slice, dir: path.join(st.worktree, "generated", st.project, slice), manifest: backed.manifest });
}
if (!built.length) { console.error("No slice has been built green yet, so there is nothing to check together. Build them first (scripts/build.ts)."); process.exit(2); }
if (skipped.length) console.log(`Not included (not built green): ${skipped.join(", ")}`);
const manifest = manifestSchema.parse(JSON.parse(readFileSync(built[0]!.manifest, "utf8")));
console.log(`Checking ${built.map((b) => b.slice).join(", ")} together against the real app...`);
const report = await runCombinedGates({ manifest, slices: built.map((b) => ({ slice: b.slice, dir: b.dir })), tokensCss: `${manifest.root}/app/globals.css`, rigDir: ".work/rig-combined", workDir: ".work/combined" });
for (const c of report.conflicts) console.log(`NOTE: ${c}`);
console.log(`typecheck: ${report.typecheck.length ? report.typecheck.slice(0, 5).join("\n") : "clean"}`);
console.log(`lint: ${report.lint.length} problem(s)`);
for (const s of report.specs) console.log(`${s.green ? "GREEN" : "RED  "} ${s.id}${s.green ? "" : `  (${s.diffs.length} differences; first: ${s.diffs[0]?.message ?? ""})`}`);
console.log(`${report.specs.filter((s) => s.green).length} of ${report.specs.length} specs green across the whole app. Gates: ${report.ok ? "clean" : "not clean"}.`);
process.exit(report.specs.every((s) => s.green) && report.ok ? 0 : 1);
