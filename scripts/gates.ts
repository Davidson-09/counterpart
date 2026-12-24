// Usage: tsx scripts/gates.ts <slice> [--final] [--target kotlin|swift]
// Builds the slice's rig from its checkpoints and runs every gate. Without --final the ratchet is off, so specs that are
// still red are reported but do not fail the run. Exit code 1 means a compile, lint or ledger problem.
import { formatReport, runSlice } from "../src/slice";

const args = process.argv.slice(2);
const slice = args[0];
const flag = args.includes("--final") ? "--final" : undefined;
const target = args.includes("--target") ? (args[args.indexOf("--target") + 1] as "typescript" | "kotlin" | "swift") : undefined;
if (!slice) {
  console.error("usage: tsx scripts/gates.ts <slice> [--final]");
  process.exit(2);
}
const { report } = await runSlice(slice, { ratchet: flag === "--final", target });
console.log(formatReport(report));
process.exit(report.ok ? 0 : 1);
