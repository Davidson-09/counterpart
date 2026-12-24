// Where the finished mobile app source code goes.
//   tsx scripts/export.ts suggest --session <folder the user's session runs in> --app <web app name>
//       prints the default: a subfolder of the session folder, named after the app. ASK the user before using it.
//   tsx scripts/export.ts choose <home> --out <folder>
//       makes <folder> the MAIN CHECKOUT (a git repository; created if new, an existing repository is adopted) and remembers it in
//       <home>/output.json. Refuses a folder that holds other things and is not a repository.
//   tsx scripts/export.ts <home> [--out <folder>]
//       merges every slice that finished green into the main checkout (scripts/build.ts already does this after each green slice; this
//       is for doing it again by hand). A conflict is announced loudly, the main checkout is left untouched, and the exit code is 4.
//       Without --out it uses the remembered choice; with neither it refuses, because the user must be asked.
import path from "node:path";
import { recordMerge } from "../src/build/build";
import { assembleIntoMain } from "../src/assemble/run";
import { ensureMainCheckout, exportApp, mergeBanner, readOutput, saveOutput, suggestOutput } from "../src/output/output";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--")));

if (positional[0] === "suggest") {
  const session = flag("--session"), app = flag("--app");
  if (!session || app === undefined) { console.error("usage: tsx scripts/export.ts suggest --session <folder the session runs in> --app <web app name>"); process.exit(2); }
  console.log(suggestOutput(path.resolve(session), app));
} else if (positional[0] === "choose") {
  const home = positional[1], out = flag("--out");
  if (!home || !out) { console.error("usage: tsx scripts/export.ts choose <home> --out <folder>"); process.exit(2); }
  try {
    const m = ensureMainCheckout(out);
    saveOutput(home, out);
    console.log(`Main checkout ready: ${m.dir} (${m.created ? "new git repository" : "existing git repository"}, on branch ${m.branch}). Finished slices are merged into it.`);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
} else {
  const home = positional[0];
  if (!home) { console.error("usage: tsx scripts/export.ts <home> [--out <folder>]"); process.exit(2); }
  const out = flag("--out") ?? readOutput(home);
  if (!out) { console.error("The user has not said where they want the app source code yet. Ask them first (the default is a subfolder of the folder the session runs in: tsx scripts/export.ts suggest ...), then run this again with --out <folder>."); process.exit(2); }
  try {
    const r = exportApp({ home, out });
    let bad = false;
    for (const m of r.slices) {
      recordMerge(home, m.slice, m);
      if (m.state === "merged") console.log(`MERGED ${m.slice} into ${r.out}`);
      else if (m.state === "unchanged") console.log(`${m.slice}: the main checkout already has this version`);
      else { bad = true; console.error("\n" + (process.stderr.isTTY ? "\x1b[1;31m" : "") + mergeBanner(m, r.out) + (process.stderr.isTTY ? "\x1b[0m" : "") + "\n"); }
    }
    for (const s of r.skipped) console.log(`Not merged: ${s.slice} (${s.reason})`);
    if (!bad) {
      try {
        const a = assembleIntoMain({ home, main: r.out });
        if (a.merge.state === "merged") console.log(`MERGED the app into ${r.out}: ${a.name} (${a.slices.join(", ")})`);
        else if (a.merge.state === "unchanged") console.log("The app in the main checkout is already up to date.");
        else { bad = true; console.error("\n" + (process.stderr.isTTY ? "\x1b[1;31m" : "") + mergeBanner(a.merge, r.out) + (process.stderr.isTTY ? "\x1b[0m" : "") + "\n"); }
      } catch (e) { console.error(`The slices are merged, but the app could not be assembled: ${(e as Error).message}`); }
    }
    if (bad) process.exit(4);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
