// Usage: tsx scripts/build-status.ts <project home> [slice]
// Shows each build's state, how far it got, whether the agent is still producing files, and the end of its log.
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { readBuildState } from "../src/build/build";

const [home, only] = process.argv.slice(2);
if (!home) { console.error("usage: tsx scripts/build-status.ts <project home> [slice]"); process.exit(2); }
const root = path.join(path.resolve(home), "build");
const slices = only ? [only] : existsSync(root) ? readdirSync(root) : [];
if (!slices.length) { console.log("No builds started in this project yet."); process.exit(0); }
function activity(dir: string): { files: number; newest?: number } {
  let files = 0, newest = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 8 || files > 5000) return;
    let names: string[]; try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      if (n === "node_modules" || n === ".git" || n === "specs") continue;
      const f = path.join(d, n); let st; try { st = lstatSync(f); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(f, depth + 1); else { files++; newest = Math.max(newest, st.mtimeMs); }
    }
  };
  walk(dir, 0);
  return { files, ...(newest ? { newest } : {}) };
}
for (const slice of slices) {
  const s = readBuildState(home, slice);
  if (!s) { console.log(`${slice}: no build recorded.`); continue; }
  const a = activity(path.join(s.worktree, "generated", s.project, slice));
  const mins = s.state === "running" ? Math.round((Date.now() - new Date(s.startedAt).getTime()) / 60000) : undefined;
  console.log(`${slice}: ${s.state.toUpperCase()}${s.state === "running" ? ` (wave ${s.wave} of ${s.waves}, ${mins} min so far)` : ` (${s.waves} waves)`}${s.result ? `, ${s.result.green} of ${s.result.total} specs green` : ""}`);
  if (s.message) console.log(`  ${s.message}`);
  if (s.merge?.state === "conflict") console.log(`  !!! MERGE CONFLICT: this slice is NOT in the main checkout. Files: ${s.merge.files.join(", ")}. The agents' work is on branch ${s.merge.branch} there; finish it with: ${s.merge.command}`);
  else if (s.merge?.state === "blocked") console.log(`  !!! MERGE BLOCKED: ${s.merge.reason}`);
  else if (s.merge?.state === "merged" || s.merge?.state === "unchanged") console.log("  merged into the main checkout");
  else if (s.state === "green") console.log("  not merged into the main checkout yet: run scripts/export.ts <home>");
  console.log(`  files written for this slice so far: ${a.files}${a.newest ? `, the newest ${Math.round((Date.now() - a.newest) / 60000)} min ago` : ""}`);
  if (s.state === "running" && a.newest && Date.now() - a.newest > 30 * 60000) console.log("  ! No file has changed for over 30 minutes. It may be stuck: read the log below and ask the user whether to stop it.");
  try { const t = readFileSync(s.log, "utf8").trimEnd().split("\n").slice(-12).join("\n"); if (t) console.log("  log (last lines):\n" + t.split("\n").map((l) => "    " + l.slice(0, 200)).join("\n")); } catch { /* no log yet */ }
}
