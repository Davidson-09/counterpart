// Usage: tsx scripts/derive.ts <web app folder> [--home <dir>] [--review]
// Reads the app's screens, groups them into slices, plans the work, and (when the app has a manifest and its packages are installed)
// starts the app, proposes user journeys, and records each one twice, keeping the ones that agree as PROPOSED specs.
// It prints what it did and what to do next. Recorded specs are approved automatically (approve by default; the record says "automatic").
// Add --review to hold them for a named person instead: see review.ts and approve-slice.ts.
import path from "node:path";
import { derive, type DeriveState } from "../src/derivation/derive";
import { defaultHome, nextStep, projectIdOf } from "../src/cli/skill";

const args = process.argv.slice(2);
const web = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : "";
if (!web) { console.error("usage: tsx scripts/derive.ts <web app folder> [--home <dir>]"); process.exit(2); }
const home = path.resolve(args.includes("--home") ? args[args.indexOf("--home") + 1]! : defaultHome(web));

const seen = new Map<string, string>();
const show = (s: DeriveState) => {
  for (const x of s.steps) {
    const key = `${x.state}|${x.detail}|${x.state === "running" ? "" : `${x.done ?? ""}/${x.total ?? ""}`}`;
    if (seen.get(x.id) === key || x.state === "waiting") continue;
    seen.set(x.id, key);
    console.log(`[${new Date().toLocaleTimeString()}] ${x.label}: ${x.state}${x.total ? ` ${x.done ?? 0}/${x.total}` : ""}${x.detail ? ` - ${x.detail}` : ""}`);
  }
};
const final = await derive(home, web, { projectId: projectIdOf(web), onUpdate: show, ...(args.includes("--review") ? { holdForApproval: true } : {}) });
show(final);
console.log(`\nSlices: ${final.slices.map((x) => `${x.name} (${x.routes.length} screens, ${x.proposals} journeys, ${x.specs} proposed specs)`).join("; ") || "none"}`);
if (final.dropped.length) console.log(`Left out: ${final.dropped.length} (reasons in ${path.join(home, "derive", "state.json")})`);
console.log(`\nNEXT: ${nextStep(final, { web, home })}`);
process.exit(final.steps.find((x) => x.id === "record")?.state === "done" ? 0 : final.steps.some((x) => x.state === "failed") ? 1 : 2);
