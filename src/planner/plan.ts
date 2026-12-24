import type { Screen } from "../lens/inventory";
import type { StepDef } from "../spec";

export type PlanTask = { id: string; title: string; paths: string[]; specs: string[]; brief: string };
export type Plan = { slice: string; waves: PlanTask[][] };
export type PlanInput = {
  slice: string;
  screens: Screen[];
  journeys: { id: string; as: string; steps: StepDef[]; /** Routes the journey ends up on, from its recorded spec. */ visits?: string[] }[];
  /** Where the reference web app source lives, so a brief can point at it. */
  webRoot: string;
  /** Where the slice's files live. Default `phase1/<slice>`. */
  dir?: string;
  /** The name the gates know this slice by, when it is not just `slice` (a converted project's slice is "project/slice"). */
  gateSlice?: string;
  /** "kotlin": plan the Kotlin screens only (the inputs already exist). Default: the React Native screens. */
  target?: "kotlin";
  /** The web app runs on its own Postgres database (Drizzle or Prisma) and has a manifest: plan against the real app, not a stand-in. */
  appBacked?: { manifest: string };
};

/** "/appraisals/[id]" -> "appraisals-id". Safe as a file name, stable across runs. */
export function screenFileName(route: string): string {
  const s = route.replace(/\[|\]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  return s || "home";
}

export const pathsOverlap = (a: string, b: string): boolean => {
  const x = a.replace(/\/+$/, "");
  const y = b.replace(/\/+$/, "");
  return x === y || x.startsWith(y + "/") || y.startsWith(x + "/");
};

const patternOf = (route: string) => new RegExp("^" + route.replace(/\[[^\]]+\]/g, "[^/]+") + "$");

function brief(slice: string, s: Screen, specs: string[], file: string, webRoot: string, gate: string): string {
  return [
    `You are building ONE mobile screen for the "${slice}" slice of Counterpart: the screen for the web route ${s.route}.`,
    ``,
    `Reference (the web is the truth): ${webRoot}/${s.file} and the components and server actions it imports. Read them before writing.`,
    `Write only this file: ${file}. Export \`export const <name>Route: RouteDef\`. Do not edit any other file; other agents own them.`,
    ``,
    `Specs that must go green (recorded from the real web app): ${specs.join(", ") || "none yet"}.`,
    `They are failing now. Run \`npx tsx scripts/gates.ts ${gate}\` to see exactly which nodes differ; fix and re-run. Stop after 6 runs and report what blocks you.`,
    ``,
    `Rules (ARCHITECTURE.md in the rig, enforced by the gates): a screen is state plus a pure view(); data only through ctx.api (the generated client);`,
    `time only through ctx.now(), never new Date() or Date.now(); no fetch, no URLs, no React Native imports in a screen; async work through ctx.track.`,
    `While a dialog is open, view() returns only the dialog node ({ role: "dialog", name, children }): that is what the web observer records. A field the web leaves unnamed has no name here either.`,
    `Match the web's accessible roles and names exactly, including punctuation and the order of elements. Mirror what the web does for empty, loading and error states from its source, even where no spec covers them.`,
    ``,
    `Test first: confirm the specs are red for the right reason before you write code. Do not weaken a spec or a gate. If the web does something you think is wrong, copy it and say so in your report; a human decides.`,
  ].join("\n");
}

const pascal = (name: string) => name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
const camel = (name: string) => { const p = pascal(name); return p.charAt(0).toLowerCase() + p.slice(1); };

function kotlinBrief(slice: string, s: Screen, specs: string[], file: string, webRoot: string, name: string, gate: string): string {
  return [
    `You are building ONE Kotlin screen for the "${slice}" slice of Counterpart: the screen for the web route ${s.route}.`,
    ``,
    `Reference (the web is the truth): ${webRoot}/${s.file} and the components it imports. Read them before writing. The recorded specs are in the slice folder (specs/ or the slice's journeys file).`,
    `Do not read any TypeScript screen under checkpoints/ : the Kotlin screen must come from the web app and the specs, not from a translation of another mobile screen.`,
    `Write only this file: ${file}. Do not edit any other file; other agents own them.`,
    `Read templates/kotlin-rig/ARCHITECTURE.md first, then templates/kotlin-rig/src/screens/ExampleHello.kt as the model. Run \`npx tsx scripts/kotlin-rig.ts ${gate} <outDir>\` to write out the generated client (ApiCalls.kt) so you can read the exact function names and types.`,
    ``,
    `Declare the route like this: \`val ${camel(name)}Route = RouteDef("${s.route}") { ctx -> ... }\``,
    ``,
    `Specs that must go green (recorded from the real web app): ${specs.join(", ") || "none yet"}.`,
    `They are failing now. Run \`npx tsx scripts/gates.ts ${gate} --target kotlin\` to see exactly which nodes differ; fix and re-run. Stop after 6 runs and report what blocks you.`,
    ``,
    `Rules (enforced by the Kotlin lint in the gates): a screen is a class holding state with a pure view(); data only through ctx.api; time only through ctx.now(); dates and numbers only through ctx.intl;`,
    `no clock, network, file, UI or device classes (java.net, java.time.Instant.now, Thread, android.*, and the like); async work goes through ctx.track so the rig can wait for it.`,
    `While a dialog is open, view() returns only the dialog node. Match the web's accessible roles and names exactly, including punctuation and order. Mirror empty, loading and error states from the web source.`,
    ``,
    `Do not weaken a spec or a gate. If the web does something you think is wrong, copy it and say so in your report. In your report also give: how many gate runs you used.`,
  ].join("\n");
}

function inputsBrief(i: PlanInput): string {
  const d = i.dir ?? `phase1/${i.slice}`;
  // A converted project's slice keeps its inputs test beside the other files, so two projects can have a slice of the same name.
  const testFile = i.gateSlice ? `${d}/inputs.test.ts` : `test/${i.slice}-inputs.test.ts`;
  return [
    `Produce the inputs for the "${i.slice}" slice of Counterpart: the web app runs against a stubbed backend, and mobile will talk to a contract stub. You own these files and no others:`,
    `  ${d}/slice.json, ${d}/fixtures.json, ${d}/contract.openapi.json, ${d}/contract-stub.ts, ${testFile},`,
    `  and, only if truly needed, src/stub/supabase-stub.ts (shared: every existing test must still pass).`,
    ``,
    `Model everything on the finished Phase 0 slice: phase0/fixtures/slice-a.json, phase0/contract/slice-a.openapi.json, src/stub/contract-stub.ts, test/contract.test.ts, src/slice.ts (the shape of slice.json).`,
    `The reference web app source is ${i.webRoot}. Read the routes ${i.screens.map((s) => s.route).join(", ")} and every hook, component and server action they reach.`,
    ``,
    `1. fixtures.json: the database rows the pages need, for two signed-in users (an employee and the supervisor of the employee's department), tokens tok-employee and tok-supervisor, at the frozen date 2026-06-15. Cover several states (pending, approved, rejected; a record from another tenant or department that must stay hidden).`,
    `2. Make the web app render both routes against it with NO unhandled stub requests: boot it with bootReference({ fixturePath }) (src/web/harness.ts), open each route as each user, and check ref.stub.unhandled is empty. Read how the web app queries to see what the stub must answer.`,
    `3. contract.openapi.json: OpenAPI 3.1, one operation per server action the screens use, each with an x-source pointing at the real action and file. Same style as the Phase 0 contract.`,
    `4. contract-stub.ts: export startContractStub(fixtures) returning the same ContractStub shape as src/stub/contract-stub.ts: bearer auth, tenant and role checks, realistic 4xx errors, and a writes log.`,
    `   IMPORTANT: the web app's server actions have side effects beyond the obvious row (for example notification rows, and email which is disabled). The writes log must contain every write the web performs, with the same op names ("<table>.<insert|update|delete>") and bodies, because parity compares them. Read the actions to find them.`,
    `5. ${testFile}, written first: every contract operation has an x-source naming a real function; every stub response validates against its schema; both web routes render with an empty unhandled list; the other tenant's or department's rows never appear.`,
    ``,
    `Do not copy or read any .env file; the web ref is already sandboxed with fake values. Do not touch the original web app's own repository. Report what you could not model.`,
  ].join("\n");
}

function appInputsBrief(i: PlanInput): string {
  const d = i.dir ?? `phase1/${i.slice}`;
  return [
    `Produce the inputs for the "${i.slice}" slice of Counterpart. The reference web app (${i.webRoot}) runs on its own Postgres database through its own server code. It does NOT use Supabase.`,
    `The factory starts it on a private database from the project manifest (${i.appBacked!.manifest}), so there are no fixtures and no stand-in backend to write. You own these files and no others:`,
    `  ${d}/slice.json, ${d}/contract.openapi.json, ${d}/bindings.json, ${d}/_adapters.ts, ${d}/_session.ts.`,
    ``,
    `Model all five on the finished slice phase7/saas-account/ : build-contract.ts (how the contract is written), bindings.json, _adapters.ts, _session.ts, and src/slice.ts for the shape of slice.json.`,
    `Read the routes ${i.screens.map((s) => s.route).join(", ")} and every query, component and server action they reach in ${i.webRoot}.`,
    ``,
    `1. contract.openapi.json: OpenAPI 3.1, one operation per thing the screens read or do, each with an x-source naming the real function and file. Only what these routes use. A page that reads nothing and does nothing needs no operations beyond sign-in; say so in your report.`,
    `2. bindings.json: for each operation, which of the app's own functions answers it.`,
    `3. _adapters.ts: turns what the app's own queries and actions return into what the contract promises. Call the app's own code; never copy its logic.`,
    `4. _session.ts: how a phone's bearer token becomes the app's own session (read how the web keeps its sign-in).`,
    `5. slice.json: the slice's name and its screens.`,
    ``,
    `Do not read or copy any .env file. Do not edit the web app. Report anything you could not model. If this brief does not fit the app, say exactly why in your report and write nothing you would have to invent.`,
  ].join("\n");
}

function appBrief(slice: string, s: Screen, specs: string[], file: string, webRoot: string, gate: string, dir: string, manifest: string): string {
  return [
    `You are building ONE mobile screen for the "${slice}" slice of Counterpart: the screen for the web route ${s.route}.`,
    ``,
    `Reference (the web is the truth): ${webRoot}/${s.file} and the components and server actions it imports. Read them before writing.`,
    `Write only this file: ${file}. Export \`export const <name>Route: RouteDef\`. Do not edit any other file; other agents own them.`,
    ``,
    `Specs that must go green (recorded from the real web app): ${specs.join(", ") || "none yet"}.`,
    `The screens are checked against the real app on a private database. Run \`npx tsx scripts/gates-app.ts ${gate} --dir ${dir} --manifest ${manifest} --specs specs\` to see exactly which nodes differ; fix and re-run. Stop after 6 runs and report what blocks you.`,
    ``,
    `Rules (ARCHITECTURE.md in the rig, enforced by the gates): a screen is state plus a pure view(); data only through ctx.api (the generated client);`,
    `time only through ctx.now(), never new Date() or Date.now(); no fetch, no URLs, no React Native imports in a screen; async work through ctx.track.`,
    `Match the web's accessible roles and names exactly, including punctuation and the order of elements. Mirror what the web does for empty, loading and error states from its source.`,
    ``,
    `Do not weaken a spec or a gate. If the web does something you think is wrong, copy it and say so in your report; a human decides.`,
  ].join("\n");
}

/** Split a slice into board tasks: shared inputs first, then one task per screen, each with a file of its own. */
export function planSlice(i: PlanInput): Plan {
  const owners = i.screens.map((s) => ({ s, re: patternOf(s.route) }));
  for (const j of i.journeys) {
    const routes = [...j.steps.flatMap((st) => (st.do.kind === "open" ? [st.do.route] : [])), ...(j.visits ?? [])];
    for (const r of routes) if (!owners.some((o) => o.re.test(r))) throw new Error(`journey ${j.id} visits ${r}, which no screen in this slice owns`);
  }

  if (i.target === "kotlin") {
    const d = i.dir ?? `phase1/${i.slice}`;
    const tasks: PlanTask[] = owners.map(({ s, re }) => {
      const name = screenFileName(s.route);
      const file = `${d}/checkpoints-kotlin/${name}/src/screens/${pascal(name)}.kt`;
      const specs = i.journeys
        .filter((j) => [...j.steps.flatMap((st) => (st.do.kind === "open" ? [st.do.route] : [])), ...(j.visits ?? [])].some((r) => re.test(r)))
        .map((j) => j.id);
      return { id: `${i.slice}-kotlin-screen-${name}`, title: `${i.slice}: Kotlin screen ${s.route}`, paths: [file], specs, brief: kotlinBrief(i.slice, s, specs, file, i.webRoot, name, i.gateSlice ?? i.slice) };
    });
    return { slice: i.slice, waves: [tasks] };
  }

  const inputs: PlanTask = {
    id: `${i.slice}-inputs`,
    title: i.appBacked ? `${i.slice}: contract, bindings and adapters` : `${i.slice}: fixtures, contract and contract stub`,
    paths: i.appBacked
      ? ["slice.json", "contract.openapi.json", "bindings.json", "_adapters.ts", "_session.ts"].map((f) => `${i.dir ?? `phase1/${i.slice}`}/${f}`)
      : [`${i.dir ?? `phase1/${i.slice}`}/fixtures.json`, `${i.dir ?? `phase1/${i.slice}`}/contract.openapi.json`, `${i.dir ?? `phase1/${i.slice}`}/contract-stub.ts`,
        ...(i.gateSlice ? [`${i.dir}/slice.json`, `${i.dir}/inputs.test.ts`] : [])],
    specs: [],
    brief: i.appBacked ? appInputsBrief(i) : inputsBrief(i),
  };

  const screens: PlanTask[] = owners.map(({ s, re }) => {
    const name = screenFileName(s.route);
    const file = `${i.dir ?? `phase1/${i.slice}`}/checkpoints/${name}/src/screens/${name}.ts`;
    const specs = i.journeys
      .filter((j) => [...j.steps.flatMap((st) => (st.do.kind === "open" ? [st.do.route] : [])), ...(j.visits ?? [])].some((r) => re.test(r)))
      .map((j) => j.id);
    return { id: `${i.slice}-screen-${name}`, title: `${i.slice}: screen ${s.route}`, paths: [file], specs, brief: i.appBacked ? appBrief(i.slice, s, specs, file, i.webRoot, i.gateSlice ?? i.slice, i.dir ?? `phase1/${i.slice}`, i.appBacked.manifest) : brief(i.slice, s, specs, file, i.webRoot, i.gateSlice ?? i.slice) };
  });

  const all = [inputs, ...screens];
  for (const a of all) for (const b of all) if (a !== b) for (const p of a.paths) for (const q of b.paths) if (pathsOverlap(p, q)) throw new Error(`plan has overlapping paths: ${a.id} ${p} and ${b.id} ${q}`);
  return { slice: i.slice, waves: [[inputs], screens] };
}
