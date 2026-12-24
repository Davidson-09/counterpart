import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { screenFileName } from "../planner/plan";
import { installRoutes } from "../gen/bff-install";
import { runGates, type GateReport } from "../gates/run";
import { loadSpecs } from "../slice";
import type { ContractStub } from "../stub/contract-stub";
import { bootFromManifest, type Manifest } from "./manifest";

type SpecLike = { id: string; when: { do: { kind: string; route?: string } }[]; then: { steps: { navigation: string }[] } };

/** Every screen a spec is about: the route it opens and each route it ends up on, named the way the planner names a screen's folder. */
export function screensOf(spec: SpecLike): string[] {
  const routes = [
    ...spec.when.filter((w) => w.do.kind === "open" && w.do.route).map((w) => w.do.route!),
    ...spec.then.steps.map((st) => st.navigation).filter((n) => n && n !== "stay"),
  ];
  return [...new Set(routes.map((r) => screenFileName(r)))];
}

/**
 * Which specs to judge now. `own`: the slice's own screens; a spec that opens or ends on any other screen needs another slice's screen,
 * so it goes to `later` (the combined check) and is never dropped. `built`: the checkpoints folder; while screens are being written one
 * task at a time, a spec of this slice is `waiting` until every screen it is about has been written.
 */
export function chooseSpecs<T extends SpecLike>(specs: T[], o: { own?: string[]; built?: string }): { judged: T[]; later: T[]; waiting: T[] } {
  const judged: T[] = [], later: T[] = [], waiting: T[] = [];
  for (const sp of specs) {
    const screens = screensOf(sp);
    if (o.own?.length && screens.some((x) => !o.own!.includes(x))) later.push(sp);
    else if (o.built && !screens.every((x) => existsSync(path.join(o.built!, x)))) waiting.push(sp);
    else judged.push(sp);
  }
  return { judged, later, waiting };
}

/**
 * Run a slice's gates against the real app instead of a hand-written fake API: install the generated routes into the app copy,
 * start it on a private database, sign each person in once through the phone's token route, and replay every spec through
 * the phone screens. A write the screens cause shows up as a database write, exactly as the web's would.
 */
export async function runAppGates(o: {
  manifest: Manifest; slice: string; dir: string; contract: string; sessionFile: string; checkpointsDir: string; specsDir: string; tokensCss: string; rigDir: string;
  /** For the wave that only writes the contract: there are no screens yet, so no spec can pass. Checks that the app starts with the contract, everyone can sign in through the phone route, and typecheck and lint are clean. */
  inputsOnly?: boolean;
  /** While the screens are written one task at a time: judge only the specs whose screen exists so far. The final check, without this, judges every approved spec. */
  builtOnly?: boolean;
  /** The slice's own screens. A spec that needs any other screen is not judged here; it is listed in the report as left for the combined check. */
  ownScreens?: string[];
}): Promise<GateReport & { later: string[] }> {
  installRoutes(o.slice, o.contract, o.manifest.root, { dir: o.dir, sessionFile: o.sessionFile, refusalBodies: true });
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
    const chosen = o.inputsOnly ? { judged: [], later: [], waiting: [] } : chooseSpecs(loadSpecs(o.specsDir), { ...(o.ownScreens?.length ? { own: o.ownScreens } : {}), ...(o.builtOnly ? { built: o.checkpointsDir } : {}) });
    const wanted = chosen.judged;
    const specs = wanted.map((x) => ({ ...x, given: { ...x.given, as: tokens.get(x.given.as) ?? x.given.as } }));
    rmSync(o.rigDir, { recursive: true, force: true });
    mkdirSync(o.rigDir, { recursive: true });
    const overlays = o.inputsOnly || !existsSync(o.checkpointsDir) ? [] : readdirSync(o.checkpointsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(o.checkpointsDir, d.name));
    const report = await runGates({ rigDir: o.rigDir, overlays, contractPath: o.contract, tokensCssPath: o.tokensCss, specs, stub, knownFailures: [] });
    return { ...report, later: chosen.later.map((x) => x.id) };
  } finally {
    await app.close();
    rmSync(o.rigDir, { recursive: true, force: true });
  }
}
