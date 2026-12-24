// Usage: tsx scripts/swift-rig.ts <slice> <outDir>
// Writes the Swift client generated from the slice's contract (ApiCalls.swift) so a screen author can read the exact names and types.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadSlice } from "../src/slice";
import { generateSwiftClient } from "../src/gen/openapi-swift";

const [slice, outDir] = process.argv.slice(2);
if (!slice || !outDir) {
  console.error("usage: tsx scripts/swift-rig.ts <slice> <outDir>");
  process.exit(2);
}
const config = await loadSlice(slice);
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, "ApiCalls.swift");
writeFileSync(out, generateSwiftClient(JSON.parse(readFileSync(config.contract, "utf8"))));
console.log(out);
