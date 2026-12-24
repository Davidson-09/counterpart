// Usage: tsx scripts/approve-slice.ts <home> <slice | --all> "<approver's name>" [--id <journey id>...]
// A named person approves the specs Start proposed for a slice (see src/derivation/approve.ts). Without --id, all of them.
import { approveAll, approveSlice } from "../src/derivation/approve";

const [home, slice, by, ...rest] = process.argv.slice(2);
if (!home || !slice || !by) { console.error('usage: tsx scripts/approve-slice.ts <project home> <slice> "<name>" [--id <journey id>...]'); process.exit(2); }
if (slice === "--all") {
  try { const r = approveAll({ home, by }); console.log(`${r.approved} approved by ${by}` + Object.entries(r.bySlice).map(([k, v]) => `\n  ${k}: ${v.join(", ")}`).join("")); process.exit(0); }
  catch (e) { console.error((e as Error).message); process.exit(1); }
}
const ids = rest.flatMap((a, i) => (rest[i - 1] === "--id" ? [a] : []));
try {
  const r = approveSlice({ home, slice, by, ...(ids.length ? { ids } : {}) });
  console.log(`${slice}: ${r.approved.length} approved by ${by}${r.approved.length ? ` (${r.approved.join(", ")})` : ""}${r.skipped.length ? `; skipped: ${r.skipped.map((s) => `${s.id} (${s.reason})`).join(", ")}` : ""}`);
} catch (e) { console.error((e as Error).message); process.exit(1); }
