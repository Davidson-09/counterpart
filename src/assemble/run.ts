import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { greenSlices, mergeBranchIntoMain, type MergeResult } from "../output/output";
import { assembleApp, placeApp, type Assembled } from "./assemble";

const niceName = (dir: string) => path.basename(dir).replace(/-mobile$/, "").split(/[-_ ]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ") || "App";

/** Everything the assembly needs from a project home: the green slices, the app's name, and the web app's colours when its stylesheet can be found. */
export function planAssembly(home: string, o: { name?: string; main?: string | null } = {}) {
  const { green, skipped } = greenSlices(home);
  if (!green.length) throw new Error("No slice has finished green yet, so there is no app to assemble. Build one first.");
  let tokensCss: string | undefined;
  try {
    const backed = JSON.parse(readFileSync(path.join(path.resolve(home), "slices", green[0]!.slice, "app-backed.json"), "utf8")) as { manifest: string };
    const root = (JSON.parse(readFileSync(backed.manifest, "utf8")) as { root: string }).root;
    const css = path.join(root, "app", "globals.css");
    if (existsSync(css)) tokensCss = readFileSync(css, "utf8");
  } catch { /* no stylesheet: default colours */ }
  const name = o.name ?? (o.main ? niceName(o.main) : "App");
  const assembled = assembleApp({ name, slices: green.map((g) => ({ slice: g.slice, dir: g.src })), ...(tokensCss ? { tokensCss } : {}) });
  return { name, green, skipped, assembled };
}

/** Assembles the app from the green slices and merges it into the main checkout, like a slice. Throws when the app cannot be assembled. */
export function assembleIntoMain(o: { home: string; main: string; name?: string }): { merge: MergeResult; assembled: Assembled; name: string; slices: string[] } {
  const p = planAssembly(o.home, { name: o.name, main: o.main });
  if (p.assembled.problems.length) throw new Error(p.assembled.problems.join(" "));
  const merge = mergeBranchIntoMain({ main: o.main, label: "app", populate: (wt) => placeApp(wt, p.assembled.files) });
  return { merge, assembled: p.assembled, name: p.name, slices: p.green.map((g) => g.slice) };
}
