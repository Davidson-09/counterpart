// Usage: tsx scripts/apply-decisions.ts <project home> [answers.json]   (reads standard input when no file is given)
// Applies what the review page sent: build = approved under the person's name, skip = kept out, change = stays waiting with a note.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { applyDecisions, parseDecisionInput } from "../src/derivation/decisions";

const [home, file] = process.argv.slice(2);
if (!home) { console.error("usage: tsx scripts/apply-decisions.ts <project home> [answers.json]  (or pipe the JSON in)"); process.exit(2); }
let text: string;
try { text = readFileSync(file ?? 0, "utf8"); } catch (e) { console.error(`Could not read the answers: ${(e as Error).message}`); process.exit(2); }
let input: ReturnType<typeof parseDecisionInput>;
try { input = parseDecisionInput(text); } catch (e) { console.error((e as Error).message); process.exit(2); }
let r: ReturnType<typeof applyDecisions>;
try { r = applyDecisions({ home, by: input.by, decisions: input.decisions }); } catch (e) { console.error((e as Error).message); process.exit(2); }

console.log(`Applied for ${input.by}: ${r.built.length} built, ${r.skipped.length} skipped, ${r.changes.length} to change${r.problems.length ? `, ${r.problems.length} not applied` : ""}.`);
for (const b of r.built) console.log(`  approved   ${b}`);
for (const s of r.skipped) console.log(`  skipped    ${s}`);
for (const c of r.changes) console.log(`  CHANGE     ${c.slice}/${c.id}: ${c.comment}`);
for (const n of r.notes) console.log(`  note       ${n.slice}/${n.id}: ${n.comment}`);
for (const p of r.problems) console.log(`  NOT APPLIED ${p.slice}/${p.id}: ${p.reason}`);
if (input.general) {
  mkdirSync(path.join(path.resolve(home), "review"), { recursive: true });
  appendFileSync(path.join(path.resolve(home), "review", "notes.log"), JSON.stringify({ by: input.by, at: new Date().toISOString(), note: input.general }) + "\n");
  console.log(`  note for the whole run: ${input.general}`);
}
if (r.changes.length || r.notes.length || input.general) console.log("\nNEXT: act on every CHANGE and note above (re-record or edit the journey, then run scripts/derive.ts again), then regenerate the page with scripts/review-page.ts so the person sees the result.");
else if (r.built.length) console.log("\nNEXT: nothing left to decide for these. Regenerate the page with scripts/review-page.ts if more specs are waiting.");
process.exit(r.problems.length ? 1 : 0);
