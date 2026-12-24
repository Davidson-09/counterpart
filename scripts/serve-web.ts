// Usage: tsx scripts/serve-web.ts <home>
// Starts the WEB app on a private throw-away database, with the phone routes the factory generated installed, and keeps it running
// until you press Ctrl+C. Point the phone app at it to try the whole thing: EXPO_PUBLIC_API_BASE_URL=<printed address>.
// The routes are written into the web app's folder from the manifest (`root`), so that folder should be a copy, not your own checkout.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assembleApp } from "../src/assemble/assemble";
import { greenSlices } from "../src/output/output";
import os from "node:os";
import { apiUrl, lanIPv4 } from "../src/run/addresses";
import { bootFromManifest, manifestSchema } from "../src/target/manifest";

const home = process.argv[2];
if (!home) { console.error("usage: tsx scripts/serve-web.ts <home>"); process.exit(2); }
const { green } = greenSlices(home);
if (!green.length) { console.error("No slice has finished green yet, so there are no phone routes to serve. Build one first."); process.exit(2); }
const backed = JSON.parse(readFileSync(path.join(path.resolve(home), "slices", green[0]!.slice, "app-backed.json"), "utf8")) as { manifest: string };
const manifest = manifestSchema.parse(JSON.parse(readFileSync(backed.manifest, "utf8")));
const a = assembleApp({ name: manifest.name, slices: green.map((g) => ({ slice: g.slice, dir: g.src })) });
if (a.problems.length) { for (const p of a.problems) console.error(`PROBLEM: ${p}`); process.exit(1); }

const root = path.resolve(manifest.root);
console.log(`Installing the phone routes into ${root} (this folder is changed: use a copy of the web app).`);
for (const [rel, text] of Object.entries(a.files)) {
  if (!rel.startsWith("server/web/")) continue;
  const f = path.join(root, rel.slice("server/web/".length));
  mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text);
}
const app = await bootFromManifest(manifest, { noBrowser: true });
console.log(`\nThe web app is running at ${app.web.url}`);
const port = Number(new URL(app.web.url).port);
console.log(`Phone API address (for EXPO_PUBLIC_API_BASE_URL): ${app.web.url}/api/mobile/v1`);
console.log(`  Android emulator:        ${apiUrl("android", port, [])}`);
const lan = lanIPv4(os.networkInterfaces());
console.log(lan.length ? `  Real phone on this Wi-Fi: ${apiUrl("phone", port, lan)}` : "  Real phone on this Wi-Fi: (this computer is not on a network a phone could use)");
console.log("Accounts you can sign in with (made-up data, private database):");
for (const p of manifest.people) console.log(`  ${p.email}  /  ${p.password}   (${p.slug})`);
console.log("\nPress Ctrl+C to stop.");
let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { if (stopping) return; stopping = true; console.log("stopping..."); app.close().finally(() => process.exit(0)); });
await new Promise(() => {});
