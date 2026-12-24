// Usage: tsx scripts/review.ts list --home <dir> [--json]
// Lists the specs waiting for approval, slice by slice: what each opens, the words on its first screen, made-up data it relied on,
// and whether it recorded an error page. Approved ones are shown with who approved them.
import path from "node:path";
import { readProposals } from "../src/derivation/approve";

const args = process.argv.slice(2);
if (args[0] !== "list" || !args.includes("--home")) { console.error("usage: tsx scripts/review.ts list --home <dir> [--json]"); process.exit(2); }
const list = readProposals(path.resolve(args[args.indexOf("--home") + 1]!));
if (args.includes("--json")) { console.log(JSON.stringify(list, null, 2)); process.exit(0); }
if (!list.length) { console.log("Nothing is proposed. Run derive.ts first."); process.exit(0); }
for (const s of list) {
  const skipped = s.specs.filter((x) => !x.approved && x.decision === "skip").length;
  const waiting = s.specs.filter((x) => !x.approved).length - skipped;
  console.log(`\n${s.slice}: ${waiting} waiting, ${s.specs.filter((x) => x.approved).length} approved${skipped ? `, ${skipped} skipped` : ""}`);
  for (const x of s.specs) {
    const flags = [x.changedSince ? `CHANGED since ${x.changedSince.by} approved it - needs a new decision` : "", x.looksBroken ? "LOOKS LIKE AN ERROR PAGE - do not approve" : "", x.standIns?.length ? `made-up data from ${x.standIns.join(", ")}` : "", x.unreadable ? "could not be read" : ""].filter(Boolean).join("; ");
    console.log(`  ${x.approved ? `[approved by ${x.approvedBy}]` : x.decision === "skip" ? "[skipped]" : x.decision === "change" ? "[change requested]" : "[waiting]"} ${x.id}  opens ${x.opens ?? "?"}  (${x.steps ?? 0} step${x.steps === 1 ? "" : "s"})${x.shows?.length ? `\n      shows: ${x.shows.join(" | ")}` : ""}${flags ? `\n      ! ${flags}` : ""}${x.comment ? `\n      note: ${x.comment}` : ""}`);
  }
}
