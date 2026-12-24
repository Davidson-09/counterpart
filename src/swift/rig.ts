/**
 * The Swift rig: build it from the template and the screens, run it as a session, and observe a spec on it in the same
 * Trace format the TypeScript and Kotlin rigs and the web give, so the differ judges them all alike.
 * It uses the Swift compiler that is on this machine; nothing is downloaded.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Spec } from "../spec";
import type { Trace } from "../trace";
import type { ContractStub } from "../stub/contract-stub";
import { generateSwiftClient } from "../gen/openapi-swift";
import { measured } from "../kotlin/toolchain";
import { LineSession, observeWithSession } from "../mobile/line-session";

const TEMPLATE = fileURLToPath(new URL("../../templates/swift-rig", import.meta.url));
export const SWIFTC = "/usr/bin/swiftc";

/** `src/rig/Registry.swift` lists every `let xRoute = RouteDef(...)` found in the screen files, in file order. Never edited by hand. */
export function generateSwiftRegistry(rigDir: string): string[] {
  const dir = path.join(rigDir, "src/screens");
  const names: string[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".swift")).sort()) {
    const src = readFileSync(path.join(dir, f), "utf8");
    let found = 0;
    for (const m of src.matchAll(/^let\s+(\w+)\s*(?::\s*RouteDef)?\s*=\s*RouteDef\s*\(/gm)) {
      names.push(m[1]!);
      found++;
    }
    if (!found) throw new Error(`${f}: a screen file must declare a route: let <name>Route = RouteDef("/path") { ctx in ... }`);
  }
  writeFileSync(path.join(rigDir, "src/rig/Registry.swift"), `// Generated. Do not edit.\nlet routes: [RouteDef] = [\n${names.map((n) => `    ${n},`).join("\n")}\n]\n`);
  return names;
}

export type SwiftRig = { dir: string; bin: string; errors: string[]; ms: number; peakMb: number };

/** Lay the template down in `dir`, write the client for the contract, add each overlay's screens, generate the registry and compile. */
export async function buildSwiftRig(dir: string, contractPath: string, overlays: string[] = [], extraSources: string[] = []): Promise<SwiftRig> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(TEMPLATE, dir, { recursive: true });
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  writeFileSync(path.join(dir, "src/rig/ApiCalls.swift"), generateSwiftClient(contract));
  // The example screen calls getMyProfile; an app without that operation would not compile with it.
  const operations = Object.values<any>(contract.paths ?? {}).flatMap((p) => Object.values<any>(p).map((o) => o.operationId));
  if (!operations.includes("getMyProfile")) rmSync(path.join(dir, "src/screens/ExampleHello.swift"), { force: true });
  for (const o of overlays) {
    const screens = path.join(o, "src/screens");
    if (existsSync(screens)) cpSync(screens, path.join(dir, "src/screens"), { recursive: true });
  }
  generateSwiftRegistry(dir);
  const all = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : e.name.endsWith(".swift") ? [path.join(d, e.name)] : []));
  const bin = path.join(dir, "rig.bin");
  const r = await measured(SWIFTC, ["-parse-as-library", "-swift-version", "5", "-module-name", "rig", "-o", bin, ...all(path.join(dir, "src")), ...extraSources]);
  const lines = r.stderr.split("\n");
  const errors = lines.filter((l) => /: error:/.test(l)).map((l) => l.replace(/^.*\//, ""));
  return { dir, bin, errors: errors.length || r.code === 0 ? errors : [`swiftc failed: ${r.stderr.slice(0, 400)}`], ms: r.ms, peakMb: r.peakMb };
}

/** A running Swift app: JSON lines in, JSON lines out. */
export class SwiftSession extends LineSession {
  constructor(rig: SwiftRig) {
    super(rig.bin, [], "The Swift app");
  }
}

/** Run a spec's actions on the Swift app and observe each step, in the same Trace format as the web. */
export function observeOnSwift(rig: SwiftRig, spec: Spec, stub: ContractStub): Promise<Trace> {
  return observeWithSession(new SwiftSession(rig), spec, stub);
}
