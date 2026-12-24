import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateClient } from "../gen/openapi-ts";
import { extractTokens, tokensToTs } from "../gen/tokens";
import { installRoutes } from "../gen/bff-install";
import { registryText } from "../rig/registry";
import { adaptersFromSlice, mergeContracts } from "../target/combined";
import { buildHints, hintsSource } from "./hints";

/**
 * Turns the built slices into an app that runs: an Expo (React Native) project with the phone view layer, the factory's own router,
 * the API client built from the merged contract, the design tokens, every slice's screens in the registry, and the server routes the
 * phone talks to, ready to copy into the web app. Deterministic: no agent, no network.
 */
const SHELL = fileURLToPath(new URL("../../templates/expo-shell", import.meta.url));
const RIG = fileURLToPath(new URL("../../templates/rn-rig/src", import.meta.url));

/**
 * Pinned to one Expo release (SDK 58), the set that was installed, type-checked, bundled and run in a browser. A loose range ("*") made a
 * fresh `npm install` pick a React Native newer than the Expo release supports, and `expo install --fix` then failed. To move to a newer
 * Expo release, change these together and run the same check; `npx expo install --fix` keeps them aligned afterwards.
 */
const DEPS = { expo: "~58.1.5", "expo-clipboard": "~58.0.4", "expo-secure-store": "~58.0.4", "expo-status-bar": "~58.0.6", react: "19.3.0", "react-dom": "19.3.0", "react-native": "0.88.2", "react-native-web": "^0.21.4", "@expo/metro-runtime": "~58.0.19", "react-native-svg": "15.16.0" };
const DEV_DEPS = { "@types/react": "~19.3.4", typescript: "~6.0.3" };

export type AssembleSlice = { slice: string; /** the slice's generated folder: contract, adapters, bindings, session, specs, checkpoints */ dir: string };
export type Assembled = { files: Record<string, string>; conflicts: string[]; problems: string[] };

const readTree = (dir: string, base = dir): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) Object.assign(out, readTree(f, base)); else out[path.relative(base, f).split(path.sep).join("/")] = readFileSync(f, "utf8");
  }
  return out;
};
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "app";
const contractOf = (s: AssembleSlice) => JSON.parse(readFileSync(path.join(s.dir, "contract.openapi.json"), "utf8"));

/** The server routes for every slice side by side, as paths relative to the web app's root. */
function serverRoutes(ordered: AssembleSlice[]): Record<string, string> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "cps-"));
  try {
    for (const s of ordered) {
      const files = installRoutes(s.slice, path.join(s.dir, "contract.openapi.json"), tmp, { dir: s.dir, sessionFile: path.join(s.dir, "_session.ts"), refusalBodies: true });
      for (const rel of files) { const f = path.join(tmp, rel); if (existsSync(f)) writeFileSync(f, adaptersFromSlice(readFileSync(f, "utf8"), s.slice)); }
      renameSync(path.join(tmp, "app/api/mobile/v1/_adapters.ts"), path.join(tmp, `app/api/mobile/v1/_adapters_${s.slice}.ts`));
    }
    return readTree(tmp);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export function assembleApp(o: { name: string; slices: AssembleSlice[]; /** the web app's stylesheet text, for its colours */ tokensCss?: string }): Assembled {
  const problems: string[] = [];
  // Slices with the most paths go last, so a path two slices share keeps the fuller version (as in the combined check).
  const ordered = [...o.slices].sort((a, b) => Object.keys(contractOf(a).paths).length - Object.keys(contractOf(b).paths).length);
  const { contract, conflicts } = mergeContracts(ordered.map(contractOf));
  const ops = Object.values<any>(contract.paths).flatMap((p) => Object.values<any>(p).map((x) => x.operationId));
  if (!ops.includes("signIn")) problems.push("The contract has no signIn operation, so the phone cannot sign in. The contract wave must include POST /auth/token (operationId signIn).");

  const screens: { name: string; text: string }[] = [];
  for (const s of ordered) {
    const cp = path.join(s.dir, "checkpoints");
    for (const d of existsSync(cp) ? readdirSync(cp, { withFileTypes: true }).filter((e) => e.isDirectory()) : []) {
      const dir = path.join(cp, d.name, "src", "screens");
      for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "index.ts") : []) screens.push({ name: f, text: readFileSync(path.join(dir, f), "utf8") });
    }
  }
  let registry = "";
  try { registry = registryText(screens); } catch (e) { problems.push((e as Error).message); }
  if (!screens.length) problems.push("No screens were built, so there is nothing to show.");

  // How the web looked beyond what the screens say: outside links, pictures, line breaks. Specs recorded before that was kept have none.
  const approved: Parameters<typeof buildHints>[0] = [];
  for (const s of ordered) {
    const dir = path.join(s.dir, "specs");
    for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".spec.json")).sort() : []) {
      try { approved.push(JSON.parse(readFileSync(path.join(dir, f), "utf8"))); } catch { /* an unreadable spec has no hints to give */ }
    }
  }

  const slug = slugOf(o.name);
  const files: Record<string, string> = {};
  for (const [rel, text] of Object.entries(readTree(SHELL))) files[rel === "gitignore.txt" ? ".gitignore" : rel] = text.replaceAll("{{name}}", o.name).replaceAll("{{slug}}", slug);
  for (const f of ["app.ts", "protocol.ts", "intl.ts"]) files[`src/${f}`] = readFileSync(path.join(RIG, f), "utf8");
  files["src/api.ts"] = generateClient(contract);
  files["src/tokens.ts"] = tokensToTs(extractTokens(o.tokensCss ?? ""));
  files["src/screens/index.ts"] = registry;
  files["src/hints.ts"] = hintsSource(buildHints(approved));
  files["package.json"] = JSON.stringify({
    name: slug, version: "1.0.0", private: true, main: "index.ts",
    scripts: { start: "expo start", android: "expo start --android", ios: "expo start --ios", web: "expo start --web", typecheck: "tsc --noEmit" },
    dependencies: DEPS, devDependencies: DEV_DEPS,
  }, null, 2) + "\n";
  for (const [rel, text] of Object.entries(serverRoutes(ordered))) files[`server/web/${rel}`] = text;
  files["server/README.md"] = [
    "# The server side of the phone app", "",
    "The phone does not talk to your database. It talks to a small set of routes under `/api/mobile/v1`, which call your web app's own code.",
    "Those routes belong in the **web app**, not here.", "",
    "1. Copy everything inside `server/web/` into the root of your Next.js web app (it adds `app/api/mobile/v1/`). Review the files first: they are generated, and the `_adapters_*.ts` files import your app's own modules.",
    "2. Run your web app. The phone signs in with `POST /api/mobile/v1/auth/token` (email and password) and then sends the token on every request.",
    "3. Set `EXPO_PUBLIC_API_BASE_URL` for the phone app to the address of that server.", "",
    "`server/<slice>/` holds each slice's own contract, bindings and adapters as the factory made them; `specs/<slice>/` the approved specs they were checked against.", "",
  ].join("\n");
  files["README.md"] = [
    `# ${o.name} (mobile)`, "",
    `A React Native (Expo) app made by Counterpart from the web app's screens. Slices in this app: ${ordered.map((s) => s.slice).join(", ")}.`, "",
    "## Run it",
    "1. `npm install` (the library versions are pinned to one Expo release; `npx expo install --fix` re-aligns them if you change Expo).",
    "2. Get the server side running: copy `server/web/` into your web app (see `server/README.md`) and start the web app.",
    "3. Tell the phone app where the server is: `EXPO_PUBLIC_API_BASE_URL=http://<your computer's address>:3000/api/mobile/v1 npx expo start`.",
    "   On the Android emulator your computer is `10.0.2.2`; on a real phone use your computer's address on the same network, not `localhost`.",
    "4. Press `i` or `a` in the Expo terminal for the iOS simulator or the Android emulator, or scan the code with Expo Go on a phone. Sign in with an account of the web app.",
    "   The browser (`w`) does not work against the generated server routes: a browser blocks calls to another address and cannot send the cookie the server reads. A phone has neither problem.", "",
    "## Where things are",
    "- `src/screens/` the screens the agents wrote (what each screen shows and does). Do not put React Native code in them.",
    "- `src/view/` the phone view layer: it draws what the screens describe, handles sign-in, the menu and Back.",
    "- `src/api.ts` the typed client for the server, built from the contract. `src/tokens.ts` the web app's colours.",
    "- `server/` the server routes for your web app, and `specs/` the approved behaviour the screens were checked against.", "",
    "## What to know",
    "- It draws exactly what each screen says (headings, text, buttons, inputs) in a plain style, using the web app's colours. It is not a pixel copy of the web app.",
    "- Links to outside web pages (for example \"Deploy your own\") are drawn but do not open anything yet.",
    "- Only the screens that were built and approved are in the app. The phone has its own simple sign-in screen.",
    "- It has been run in a browser against the real server (sign in, every screen, going back, a write, sign out). It has not been run on a phone or the iOS and Android simulators yet.", "",
    "Before publishing to a store, change the app id in `app.json` (`com.example.…`) and add your own icons.", "",
  ].join("\n");
  return { files, conflicts, problems };
}

/** Writes the app's files into a checkout of the branch, taking away files an earlier version wrote that this one does not have. */
export function placeApp(wt: string, files: Record<string, string>): void {
  const list = path.join(wt, "server", "app-files.json");
  try { for (const f of (JSON.parse(readFileSync(list, "utf8")) as { files: string[] }).files) rmSync(path.join(wt, f), { force: true }); } catch { /* the first time */ }
  for (const [rel, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true }); writeFileSync(path.join(wt, rel), text); }
  mkdirSync(path.dirname(list), { recursive: true });
  writeFileSync(list, JSON.stringify({ files: Object.keys(files).sort() }, null, 2) + "\n");
}
