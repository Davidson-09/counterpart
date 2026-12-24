// Usage: tsx scripts/review-page.ts <project home> [--app <name>] [--out <file>]
// Writes one HTML page for deciding which proposed specs get built (build / skip / change, with notes for the agent).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readProposals } from "../src/derivation/approve";
import { renderReviewPage } from "../src/derivation/review-page";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const home = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--")));
if (!home) { console.error("usage: tsx scripts/review-page.ts <project home> [--app <name>] [--out <file>]"); process.exit(2); }
const abs = path.resolve(home);
const groups = readProposals(abs);
if (!groups.length) { console.error(`No proposed specs in ${abs}/slices yet. Run scripts/derive.ts first.`); process.exit(1); }
let app = flag("--app");
if (!app) { try { app = JSON.parse(readFileSync(path.join(abs, "manifest.json"), "utf8")).name; } catch { /* no manifest */ } }
app ??= path.basename(path.dirname(abs)) || "web app";
const out = path.resolve(flag("--out") ?? path.join(abs, "review", "spec-review.html"));
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, renderReviewPage(groups, { appName: app, home: abs }));
const waiting = groups.reduce((n, g) => n + g.specs.filter((s) => !s.approved).length, 0);
console.log(`Wrote ${out}  (${waiting} spec${waiting === 1 ? "" : "s"} waiting)`);
console.log(`Open it:   npx -y lavish-axi ${out}`);
console.log(`Then wait: npx -y lavish-axi poll ${out}   (the person's answers arrive as one message)`);
console.log(`Apply them: npx tsx scripts/apply-decisions.ts ${abs} < answers.json`);
if (!existsSync(out)) process.exit(1);
