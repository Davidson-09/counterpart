import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { installRoutes } from "../gen/bff-install";
import { runGates, type GateReport } from "../gates/run";
import { loadSpecs } from "../slice";
import type { ContractStub } from "../stub/contract-stub";
import { bootFromManifest, type Manifest } from "./manifest";

type Json = Record<string, any>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * One contract for the whole app: every path and method and every schema from every slice. Where two slices define the same method or
 * schema differently the later one is kept and the clash is reported, never hidden.
 */
export function mergeContracts(contracts: Json[]): { contract: Json; conflicts: string[] } {
  const out: Json = { ...contracts[0], paths: {}, components: { ...(contracts[0]?.components ?? {}), schemas: {} } };
  const conflicts: string[] = [];
  for (const c of contracts) {
    for (const [p, item] of Object.entries<Json>(c.paths ?? {})) {
      out.paths[p] ??= {};
      for (const [method, op] of Object.entries<Json>(item)) {
        if (out.paths[p][method] && !same(out.paths[p][method], op)) conflicts.push(`${method.toUpperCase()} ${p} is defined differently by two slices`);
        out.paths[p][method] = op;
      }
    }
    for (const [name, schema] of Object.entries<Json>(c.components?.schemas ?? {})) {
      if (out.components.schemas[name] && !same(out.components.schemas[name], schema)) conflicts.push(`schema ${name} is defined differently by two slices`);
      out.components.schemas[name] = schema;
    }
  }
  return { contract: out, conflicts: [...new Set(conflicts)] };
}

/** A generated route imports "<up>/_adapters"; point it at this slice's own copy, so slices that share a name do not overwrite each other. */
export const adaptersFromSlice = (routeText: string, slice: string) => routeText.replace(/(from "[^"]*\/_adapters)"/g, `$1_${slice}"`);

type SpecLike = { id: string; when?: unknown; then?: unknown };
/** One copy of each spec id across slices (two slices can both carry the same journey); a disagreement between copies is reported. */
export function uniqueSpecs<T extends SpecLike>(lists: T[][]): { specs: T[]; conflicts: string[] } {
  const seen = new Map<string, T>(), conflicts: string[] = [];
  for (const sp of lists.flat()) {
    const had = seen.get(sp.id);
    if (!had) seen.set(sp.id, sp);
    else if (!same([had.when, had.then], [sp.when, sp.then])) conflicts.push(`spec ${sp.id} differs between two slices; the first one is used`);
  }
  return { specs: [...seen.values()], conflicts };
}

export type CombinedSlice = { slice: string; /** the slice's folder with contract, adapters, bindings, session, specs, checkpoints */ dir: string };

/**
 * Judge every approved spec of every built slice together, against the real app: all slices' routes installed side by side (each with its
 * own adapters), one merged contract for the phone client, every screen laid in, and each person signed in once through the phone route.
 * This is where a journey that goes from one slice's screen to another's is checked.
 */
export async function runCombinedGates(o: {
  manifest: Manifest; slices: CombinedSlice[]; tokensCss: string; rigDir: string; workDir: string;
}): Promise<GateReport & { conflicts: string[] }> {
  // Slices with the most paths go last, so a path two slices share keeps the fuller version.
  const ordered = [...o.slices].sort((a, b) => Object.keys(JSON.parse(readFileSync(path.join(a.dir, "contract.openapi.json"), "utf8")).paths).length - Object.keys(JSON.parse(readFileSync(path.join(b.dir, "contract.openapi.json"), "utf8")).paths).length);
  const { contract, conflicts } = mergeContracts(ordered.map((s) => JSON.parse(readFileSync(path.join(s.dir, "contract.openapi.json"), "utf8"))));
  rmSync(o.workDir, { recursive: true, force: true }); mkdirSync(o.workDir, { recursive: true });
  const contractPath = path.join(o.workDir, "contract.openapi.json");
  writeFileSync(contractPath, JSON.stringify(contract, null, 2));
  const root = path.resolve(o.manifest.root);
  for (const s of ordered) {
    const files = installRoutes(s.slice, path.join(s.dir, "contract.openapi.json"), root, { dir: s.dir, sessionFile: path.join(s.dir, "_session.ts"), refusalBodies: true });
    for (const rel of files) { const f = path.join(root, rel); if (existsSync(f)) writeFileSync(f, adaptersFromSlice(readFileSync(f, "utf8"), s.slice)); }
    const adapters = path.join(root, "app/api/mobile/v1/_adapters.ts");
    renameSync(adapters, path.join(root, `app/api/mobile/v1/_adapters_${s.slice}.ts`));
  }
  const specLists = ordered.map((s) => loadSpecs(path.join(s.dir, "specs")));
  const { specs: all, conflicts: specConflicts } = uniqueSpecs(specLists);
  const app = await bootFromManifest(o.manifest);
  try {
    const tokens = new Map<string, string>();
    for (const p of o.manifest.people) {
      const r = await fetch(`${app.web.url}/api/mobile/v1/auth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: p.email, password: p.password }) });
      if (!r.ok) throw new Error(`could not sign ${p.slug} in through the phone route: ${r.status}`);
      tokens.set(p.slug, ((await r.json()) as { token: string }).token);
    }
    const written: { op: string; body: unknown }[] = [];
    const stub: ContractStub = {
      url: `${app.web.url}/api`,
      get writes() { written.push(...app.drainWritesNow().map((w) => ({ op: w.op, body: w.body }))); return written; },
      unhandled: [],
      reset: () => { app.target.reset(); app.drainWritesNow(); written.length = 0; },
      stop: async () => {},
    };
    const specs = all.map((x) => ({ ...x, given: { ...x.given, as: tokens.get(x.given.as) ?? x.given.as } }));
    rmSync(o.rigDir, { recursive: true, force: true }); mkdirSync(o.rigDir, { recursive: true });
    const overlays = ordered.flatMap((s) => { const cp = path.join(s.dir, "checkpoints"); return existsSync(cp) ? readdirSync(cp, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(cp, d.name)) : []; });
    const report = await runGates({ rigDir: o.rigDir, overlays, contractPath, tokensCssPath: o.tokensCss, specs, stub, knownFailures: [] });
    return { ...report, conflicts: [...conflicts, ...specConflicts] };
  } finally {
    await app.close();
    rmSync(o.rigDir, { recursive: true, force: true });
  }
}
