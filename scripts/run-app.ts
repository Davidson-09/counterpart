// Usage: tsx scripts/run-app.ts <home> [--phone | --android | --ios]
// Runs the built app so you can use it: starts the web app on a private throw-away database with the phone routes (scripts/serve-web.ts),
// installs the app's packages in the main checkout if needed, and starts Expo with the app pointed at that server.
//   --phone    (default) a real phone on the same Wi-Fi: scan the QR code with Expo Go (Android) or the Camera app (iPhone, then Expo Go)
//   --android  the Android emulator (it must already be running)      --ios  the iOS simulator
// Ctrl+C stops both. Needs Node and an internet connection the first time (npm install).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readOutput } from "../src/output/output";
import { apiUrl, lanIPv4, missingPackages, type Target } from "../src/run/addresses";

const args = process.argv.slice(2);
const home = args.find((a) => !a.startsWith("--"));
const target: Target = args.includes("--android") ? "android" : args.includes("--ios") ? "ios" : "phone";
if (!home) { console.error("usage: tsx scripts/run-app.ts <home> [--phone | --android | --ios]"); process.exit(2); }
const main = readOutput(home);
if (!main || !existsSync(path.join(main, "package.json"))) { console.error("There is no assembled app yet. Build a slice first (scripts/build.ts), or run scripts/export.ts <home>; the main checkout must hold package.json."); process.exit(2); }
const root = path.resolve(import.meta.dirname, "..");
const run = (cmd: string, a: string[], o: { cwd: string; env?: NodeJS.ProcessEnv; stdio?: "inherit" | "pipe" }) => spawn(cmd, a, { cwd: o.cwd, env: { ...process.env, ...o.env }, stdio: o.stdio === "pipe" ? ["ignore", "pipe", "pipe"] : "inherit" });

if (missingPackages(main).length) {
  console.log(`Installing the app's packages in ${main} (first time only; this runs the packages' install scripts)...`);
  const code = await new Promise<number>((res) => run("npm", ["install", "--no-audit", "--no-fund"], { cwd: main }).on("exit", (c) => res(c ?? 1)));
  if (code !== 0) { console.error("npm install failed. Fix that first (see the output above)."); process.exit(1); }
}

const kids: ChildProcess[] = [];
const stopAll = () => { for (const k of kids) if (k.exitCode === null) k.kill("SIGTERM"); };
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopAll(); setTimeout(() => process.exit(0), 3000).unref(); });

console.log("Starting the web app on a private database (about a minute the first time)...");
const web = run("npx", ["tsx", "scripts/serve-web.ts", home], { cwd: root, stdio: "pipe" });
kids.push(web);
let port = 0, text = "";
const onData = (d: Buffer) => { const t = d.toString(); text += t; process.stdout.write(t); const m = /Phone API address[^\n]*:(\d+)\/api\/mobile\/v1/.exec(text); if (m && !port) port = Number(m[1]); };
web.stdout!.on("data", onData); web.stderr!.on("data", onData);
const waited = Date.now();
while (!port) {
  if (web.exitCode !== null) { console.error("The web app did not start (see above)."); process.exit(1); }
  if (Date.now() - waited > 240_000) { console.error("The web app took too long to start."); stopAll(); process.exit(1); }
  await new Promise((r) => setTimeout(r, 500));
}
const lan = lanIPv4(os.networkInterfaces());
let url: string;
try { url = apiUrl(target, port, lan); } catch (e) { console.error((e as Error).message); stopAll(); process.exit(1); }
console.log(`\nThe app will talk to: ${url}`);
if (target === "phone") console.log(`Your phone must be on the same Wi-Fi as this computer (${lan[0]}). If macOS asks whether to allow incoming connections for node, choose Allow.\n`);

const expo = run("npx", ["expo", "start", ...(target === "phone" ? ["--lan"] : target === "android" ? ["--android"] : ["--ios"])], {
  cwd: main, env: { EXPO_PUBLIC_API_BASE_URL: url, ...(target === "phone" && lan[0] ? { REACT_NATIVE_PACKAGER_HOSTNAME: lan[0] } : {}) },
});
kids.push(expo);
expo.on("exit", () => { stopAll(); process.exit(0); });
