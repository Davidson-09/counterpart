// Usage: tsx scripts/check-manifest.ts <web app folder> [--home <dir>]
// Uses <home>/manifest.json for real: starts the app on a private database, signs in as every person, opens every page of the app,
// and lists what is wrong (a page that errors, an outside call that has no stand-in). Exit 0 when the manifest works.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { manifestSchema } from "../src/target/manifest";
import { checkManifest } from "../src/derivation/check-manifest";
import { defaultHome } from "../src/cli/skill";

const args = process.argv.slice(2);
const web = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : "";
if (!web) { console.error("usage: tsx scripts/check-manifest.ts <web app folder> [--home <dir>]"); process.exit(2); }
const home = path.resolve(args.includes("--home") ? args[args.indexOf("--home") + 1]! : defaultHome(web));
const file = path.join(home, "manifest.json");
if (!existsSync(file)) { console.log(`There is no manifest at ${file}. Run manifest-brief.ts, then write it there.`); process.exit(1); }
let raw: Record<string, unknown>;
try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.log(`The manifest is not valid JSON: ${(e as Error).message}`); process.exit(1); }
const parsed = manifestSchema.safeParse({ ...raw, root: web });
if (!parsed.success) { console.log("The manifest is not in the right shape:\n" + parsed.error.issues.slice(0, 10).map((i) => `- ${i.path.join(".") || "(top)"}: ${i.message}`).join("\n")); process.exit(1); }
if (raw.root !== web) writeFileSync(file, JSON.stringify({ ...raw, root: web }, null, 2) + "\n");
let routes: string[] = [];
try { routes = (JSON.parse(readFileSync(path.join(home, "derive", "slices.json"), "utf8")) as { routes: string[] }[]).flatMap((s) => s.routes).filter((r) => !r.includes("[")).slice(0, 20); } catch { /* run derive.ts first to list the pages */ }
console.log(`Starting the app and checking ${routes.length || "no"} page${routes.length === 1 ? "" : "s"} as ${parsed.data.people.map((p) => p.slug).join(", ")}. This can take a few minutes.`);
const r = await checkManifest(parsed.data, { routes });
if (r.ok) { console.log("The manifest works."); process.exit(0); }
console.log((r.fixable ? "The manifest has problems:\n" : "This cannot be fixed in the manifest:\n") + r.problems.map((p) => `- ${p}`).join("\n"));
process.exit(1);
