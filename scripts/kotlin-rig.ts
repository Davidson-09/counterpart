// Usage: tsx scripts/kotlin-rig.ts <slice> <outDir>
// Writes the Kotlin client generated from the slice's contract (ApiCalls.kt) so a screen author can read the exact names and types.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadSlice } from "../src/slice";
import { generateKotlinClient } from "../src/gen/openapi-kt";

const [slice, outDir] = process.argv.slice(2);
if (!slice || !outDir) {
  console.error("usage: tsx scripts/kotlin-rig.ts <slice> <outDir>");
  process.exit(2);
}
const config = await loadSlice(slice);
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, "ApiCalls.kt");
writeFileSync(out, generateKotlinClient(JSON.parse(readFileSync(config.contract, "utf8"))));
console.log(out);
