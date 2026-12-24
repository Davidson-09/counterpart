// Usage: tsx scripts/assemble.ts <home> [--name "App name"] [--files-only <folder>]
// Turns the slices that finished green into an app that runs: the Expo (React Native) project, the phone view layer, the API client,
// the screens' registry, and the server routes for the web app. It is merged into the main checkout like a slice (so the person's own
// edits are kept and a conflict is announced loudly). --files-only writes the files to a plain folder instead, for trying it out.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { placeApp } from "../src/assemble/assemble";
import { planAssembly } from "../src/assemble/run";
import { mergeBanner, mergeBranchIntoMain, readOutput } from "../src/output/output";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const home = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--")));
if (!home) { console.error('usage: tsx scripts/assemble.ts <home> [--name "App name"] [--files-only <folder>]'); process.exit(2); }

const main = readOutput(home);
let plan: ReturnType<typeof planAssembly>;
try { plan = planAssembly(home, { ...(flag("--name") ? { name: flag("--name")! } : {}), main }); } catch (e) { console.error((e as Error).message); process.exit(2); }
const { green, skipped, name, assembled: a } = plan;
for (const c of a.conflicts) console.log(`NOTE: ${c}`);
if (a.problems.length) { for (const p of a.problems) console.error(`PROBLEM: ${p}`); process.exit(1); }
console.log(`Assembled ${name}: ${Object.keys(a.files).length} files from ${green.map((g) => g.slice).join(", ")}${skipped.length ? ` (left out: ${skipped.map((s) => `${s.slice} ${s.reason}`).join(", ")})` : ""}.`);

const plain = flag("--files-only");
if (plain) {
  rmSync(path.resolve(plain), { recursive: true, force: true }); mkdirSync(path.resolve(plain), { recursive: true });
  for (const [rel, text] of Object.entries(a.files)) { mkdirSync(path.dirname(path.join(plain, rel)), { recursive: true }); writeFileSync(path.join(plain, rel), text); }
  console.log(`Wrote the files to ${path.resolve(plain)} (not merged anywhere).`);
} else {
  if (!main) { console.error(`There is no main checkout yet. Ask the user where they want the app source code, then: npx tsx scripts/export.ts choose ${path.resolve(home)} --out <folder>`); process.exit(2); }
  const m = mergeBranchIntoMain({ main, label: "app", populate: (wt) => placeApp(wt, a.files) });
  if (m.state === "merged") console.log(`MERGED the app into the main checkout (${main}).`);
  else if (m.state === "unchanged") console.log("The main checkout already has exactly this version of the app.");
  else { console.error("\n" + (process.stderr.isTTY ? "\x1b[1;31m" : "") + mergeBanner(m, main) + (process.stderr.isTTY ? "\x1b[0m" : "") + "\n"); process.exit(4); }
}
