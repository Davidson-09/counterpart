// Usage: tsx scripts/cost.ts report [file]   |   tsx scripts/cost.ts backfill [file]
import { appendCost, costReport, readCosts, type CostRecord } from "../src/cost/ledger";

const [cmd = "report", file = "phase7/costs.jsonl"] = process.argv.slice(2);

const b = (task: string, slice: string, target: CostRecord["target"], kind: CostRecord["kind"], tokens: number): CostRecord => ({
  task, slice, target, kind, worker: "agent", startedAt: "2026-12-01T00:00:00Z", durationMs: 0, attempts: 1, tokens, toolUses: 0,
  result: "green", specsGreen: 0, humanEdits: 0, notes: "backfilled from the agent's own report; minutes and attempts not recorded",
});

if (cmd === "backfill") {
  if (readCosts(file).length) throw new Error(`${file} already has records; backfill only runs on an empty ledger`);
  const rows = [
    b("phase4-list", "phase4", "typescript", "screen", 92_718), b("phase4-create", "phase4", "typescript", "screen", 88_186), b("phase4-edit", "phase4", "typescript", "screen", 96_310),
    b("leave-employee", "leave", "typescript", "screen", 123_531), b("leave-supervisor", "leave", "typescript", "screen", 176_097),
    b("kotlin-slice-a-1", "slice-a", "kotlin", "screen", 75_000), b("kotlin-slice-a-2", "slice-a", "kotlin", "screen", 89_000),
    b("kotlin-leave-employee", "leave", "kotlin", "screen", 128_000), b("kotlin-leave-supervisor", "leave", "kotlin", "screen", 136_000),
    b("sync-delta-typescript", "leave-sync", "typescript", "delta", 56_000), b("sync-delta-kotlin", "leave-sync", "kotlin", "delta", 63_000),
    b("crash-fix", "leave-sync", "kotlin", "crash", 61_000),
  ];
  rows.forEach((r) => appendCost(file, r));
  console.log(`wrote ${rows.length} records to ${file}`);
} else {
  const r = costReport(readCosts(file));
  for (const x of r.rows) console.log(`${x.slice.padEnd(12)} ${x.target.padEnd(11)} ${x.kind.padEnd(7)} runs ${x.runs}  green ${x.green}  tokens ${x.tokens}  per green ${x.tokensPerGreen ?? "-"}`);
  console.log(`\nbuilding a screen: ${r.screens.green} green of ${r.screens.runs}, about ${r.screens.tokensPerGreen ?? "-"} tokens each`);
}
