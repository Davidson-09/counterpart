// Usage: tsx scripts/dashboard.ts [out.html]  - writes the dashboard from the files under the current folder.
import { writeFileSync } from "node:fs";
import { collectDashboard, renderDashboard } from "../src/dashboard/dashboard";
const out = process.argv[2] ?? ".work/dashboard.html";
writeFileSync(out, renderDashboard(collectDashboard(process.cwd())));
console.log(`wrote ${out}`);
