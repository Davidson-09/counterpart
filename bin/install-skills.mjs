import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const files = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))])).sort();
const same = (a, b) => {
  try {
    const fa = files(a), fb = files(b);
    return fa.join("\n") === fb.join("\n") && fa.every((f) => readFileSync(path.join(a, f)).equals(readFileSync(path.join(b, f))));
  } catch { return false; }
};

/** Copy the skills into a folder an AI tool reads. Never overwrites something the person changed unless told to. Returns the exit code. */
export function installSkills({ root, args, cwd }) {
  const flag = (n) => args.includes(n);
  const at = args.indexOf("--dir");
  const target = at >= 0 ? path.resolve(cwd, args[at + 1] ?? "") : flag("--project") ? path.join(cwd, ".claude", "skills") : path.join(os.homedir(), ".claude", "skills");
  const from = path.join(root, "skills");
  const names = readdirSync(from, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(path.join(from, e.name, "SKILL.md"))).map((e) => e.name).sort();
  const plan = names.map((n) => {
    const src = path.join(from, n), dest = path.join(target, n);
    if (!existsSync(dest) && !(() => { try { lstatSync(dest); return true; } catch { return false; } })()) return { n, src, dest, what: "new" };
    // A link back to this very package (how the factory's own folder is wired) is already what we would install.
    try { if (lstatSync(dest).isSymbolicLink() && realpathSync(dest) === realpathSync(src)) return { n, src, dest, what: "same" }; } catch { /* a broken link is a conflict */ }
    return { n, src, dest, what: same(src, dest) ? "same" : "differs" };
  });
  const conflicts = plan.filter((p) => p.what === "differs");
  if (conflicts.length && !flag("--force")) {
    console.error(`These skills already exist here and are different from the ones in this package:\n${conflicts.map((c) => `  ${c.dest}`).join("\n")}\nNothing was changed. Run again with --force to replace them (your edits will be lost).`);
    return 1;
  }
  const todo = plan.filter((p) => p.what !== "same");
  if (!todo.length) { console.log(`Both skills are already up to date in ${target}.`); return 0; }
  mkdirSync(target, { recursive: true });
  for (const p of todo) {
    rmSync(p.dest, { recursive: true, force: true });
    for (const f of files(p.src)) { mkdirSync(path.dirname(path.join(p.dest, f)), { recursive: true }); copyFileSync(path.join(p.src, f), path.join(p.dest, f)); }
  }
  console.log(`Installed ${todo.length} skill${todo.length === 1 ? "" : "s"} into ${target}: ${todo.map((p) => p.n).join(", ")}.`);
  console.log("Open your AI tool in the web app's folder and ask it to use the counterpart-specs skill.");
  console.log("For tools that do not read skill folders (Codex and others), point the tool at the SKILL.md files there.");
  return 0;
}
