import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const EXPORT_RE = /^export const (\w+)\s*:\s*RouteDef\b/gm;

/** The text of src/screens/index.ts for these screen files. Throws if a screen file exports no RouteDef, so a forgotten annotation never silently drops a route. */
export function registryText(files: { name: string; text: string }[]): string {
  const imports: string[] = [];
  const names: string[] = [];
  for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    const found = [...f.text.matchAll(EXPORT_RE)].map((m) => m[1]!).sort();
    if (found.length === 0) throw new Error(`screens/${f.name} exports no RouteDef (expected \`export const <Name>: RouteDef = ...\`)`);
    imports.push(`import { ${found.join(", ")} } from "./${f.name.slice(0, -3)}";`);
    names.push(...found);
  }
  return [
    "// Generated. Do not edit. Produced by src/rig/registry.ts from the files in this folder.",
    'import type { RouteDef } from "../protocol";',
    ...imports,
    "",
    `export const routes: RouteDef[] = [${names.join(", ")}];`,
    "",
  ].join("\n");
}

/**
 * Generate src/screens/index.ts from the screen files beside it.
 * Convention: every file in src/screens (except index.ts) exports one or more `export const X: RouteDef = ...`.
 */
export function generateRegistry(rigDir: string): void {
  const dir = path.join(rigDir, "src/screens");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "index.ts").sort().map((name) => ({ name, text: readFileSync(path.join(dir, name), "utf8") }));
  writeFileSync(path.join(dir, "index.ts"), registryText(files));
}
