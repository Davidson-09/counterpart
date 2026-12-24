// Usage: tsx scripts/manifest-brief.ts <web app folder> [--home <dir>]
// Prints what you need to write the app's manifest: the facts found in its source, the format, how to stand in for outside services.
import path from "node:path";
import { manifestBrief } from "../src/derivation/draft-manifest";
import { defaultHome } from "../src/cli/skill";

const args = process.argv.slice(2);
const web = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : "";
if (!web) { console.error("usage: tsx scripts/manifest-brief.ts <web app folder> [--home <dir>]"); process.exit(2); }
const home = path.resolve(args.includes("--home") ? args[args.indexOf("--home") + 1]! : defaultHome(web));
const b = manifestBrief(web, { home });
if (!b.supported) { console.log(`A manifest cannot describe this app yet: ${b.reason}`); process.exit(3); }
console.log(b.text);
