// Adds how each recorded page looked (outside links, pictures, line breaks) to specs recorded before the factory kept that.
// It replays each journey on the web app and writes only when the page still looks exactly as recorded; what was
// approved is untouched. Usage: npx tsx scripts/refresh-presentation.ts <project home> [--slice <name>]
import { readFileSync } from "node:fs";
import path from "node:path";
import { greenSlices } from "../src/output/output";
import { observeWithPresentation } from "../src/observer/record";
import { refreshPresentation } from "../src/observer/refresh";
import { bootFromManifest, manifestSchema } from "../src/target/manifest";

const args = process.argv.slice(2);
const home = args.find((a) => !a.startsWith("--"));
const sliceAt = args.indexOf("--slice");
const slice = sliceAt >= 0 ? args[sliceAt + 1] : undefined;
if (!home) { console.error("Usage: npx tsx scripts/refresh-presentation.ts <project home> [--slice <name>]"); process.exit(2); }

const manifest = manifestSchema.parse(JSON.parse(readFileSync(path.join(path.resolve(home), "manifest.json"), "utf8")));
const green = (() => { try { return greenSlices(home).green; } catch { return []; } })();
console.log("Starting the web app (the first start can take a minute)...");
const app = await bootFromManifest(manifest);
try {
  const r = await refreshPresentation({
    home,
    ...(slice ? { slice } : {}),
    observe: (spec) => observeWithPresentation(app.target, spec.given.as, spec.when, spec.id),
    extraDirs: (s) => green.filter((g) => g.slice === s).map((g) => path.join(g.src, "specs")),
  });
  for (const id of r.updated) console.log(`  updated   ${id}`);
  for (const s of r.skipped) console.log(`  skipped   ${s.id}: ${s.reason}`);
  console.log(`${r.updated.length} updated, ${r.skipped.length} skipped.`);
} finally {
  await app.close();
}
