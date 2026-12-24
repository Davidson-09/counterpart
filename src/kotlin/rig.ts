/**
 * The Kotlin rig: build it from the template and the screens, run it as a session, and observe a spec on it in the same
 * Trace format the TypeScript rig and the web give, so the differ judges all three alike.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Spec } from "../spec";
import type { Trace } from "../trace";
import type { ContractStub } from "../stub/contract-stub";
import { generateKotlinClient } from "../gen/openapi-kt";
import { classpath, compileKotlin, kotlinTools } from "./toolchain";
import { LineSession, observeWithSession } from "../mobile/line-session";

const TEMPLATE = fileURLToPath(new URL("../../templates/kotlin-rig", import.meta.url));

/** `src/screens/Registry.kt` lists every `val xRoute = RouteDef(...)` found in the screen files, in file order. Never edited by hand. */
export function generateKotlinRegistry(rigDir: string): string[] {
  const dir = path.join(rigDir, "src/screens");
  const names: string[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".kt") && x !== "Registry.kt").sort()) {
    const src = readFileSync(path.join(dir, f), "utf8");
    let found = 0;
    for (const m of src.matchAll(/^val\s+(\w+)\s*(?::\s*RouteDef)?\s*=\s*RouteDef\s*\(/gm)) {
      names.push(m[1]!);
      found++;
    }
    if (!found) throw new Error(`${f}: a screen file must declare a route: val <name>Route = RouteDef("/path") { ctx -> ... }`);
  }
  writeFileSync(path.join(rigDir, "src/rig/Registry.kt"), `// Generated. Do not edit.\npackage rig\n\nval routes: List<RouteDef> = listOf(\n${names.map((n) => `    screens.${n},`).join("\n")}\n)\n`);
  return names;
}

export type KotlinRig = { dir: string; jar: string; errors: string[]; ms: number; peakMb: number };

/** Lay the template down in `dir`, add each overlay's screens, generate the registry and compile. */
export async function buildKotlinRig(dir: string, contractPath: string, overlays: string[] = [], extraSources: string[] = []): Promise<KotlinRig> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(TEMPLATE, dir, { recursive: true });
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  writeFileSync(path.join(dir, "src/rig/ApiCalls.kt"), generateKotlinClient(contract));
  // The example screen calls getMyProfile; an app without that operation would not compile with it.
  const operations = Object.values<any>(contract.paths).flatMap((p) => Object.values<any>(p).map((o) => o.operationId));
  if (!operations.includes("getMyProfile")) rmSync(path.join(dir, "src/screens/ExampleHello.kt"), { force: true });
  for (const o of overlays) {
    const screens = path.join(o, "src/screens");
    if (existsSync(screens)) cpSync(screens, path.join(dir, "src/screens"), { recursive: true });
  }
  generateKotlinRegistry(dir);
  const all = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : e.name.endsWith(".kt") ? [path.join(d, e.name)] : []));
  const jar = path.join(dir, "rig.jar");
  const b = await compileKotlin({ sources: [...all(path.join(dir, "src")), ...extraSources], out: jar, serialization: true });
  return { dir, jar, errors: b.errors, ms: b.ms, peakMb: b.peakMb };
}

/** A running Kotlin app: JSON lines in, JSON lines out. */
export class KotlinSession extends LineSession {
  constructor(rig: KotlinRig) {
    const t = kotlinTools();
    super(t.java, ["-Xmx512m", "-cp", [rig.jar, classpath(t)].join(":"), "rig.MainKt"], "The Kotlin app");
  }
}

/** Run a spec's actions on the Kotlin app and observe each step, in the same Trace format as the web. */
export function observeOnKotlin(rig: KotlinRig, spec: Spec, stub: ContractStub): Promise<Trace> {
  return observeWithSession(new KotlinSession(rig), spec, stub);
}
