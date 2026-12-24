import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { autoApprove } from "./approve";
import { inventory } from "../lens/inventory";
import { planSlice } from "../planner/plan";
import { detectStack } from "./stack";
import { planInstall } from "../project/install";
import { manifestSchema, type Manifest } from "../target/manifest";
import type { DraftResult } from "./draft-manifest";
import type { ObserveTarget } from "../observer/record";
import type { ExploreOptions, ExploreResult } from "../discover/explore";
import type { Spec } from "../spec";

export type StepId = "slices" | "plan" | "manifest" | "explore" | "record";
export type StepState = "waiting" | "running" | "done" | "skipped" | "failed";
export type DeriveStep = { id: StepId; label: string; state: StepState; detail: string; startedAt?: string; finishedAt?: string; done?: number; total?: number };
export type LogLine = { at: string; text: string };
export type SliceInfo = { name: string; routes: string[]; proposals: number; specs: number };
/** Something the factory needs a person to allow before it goes on. */
export type Permission = { id: string; kind: "install"; title: string; detail: string; /** The exact command that would run. */ command: string; /** Where it would run. */ folder: string };
export type Answer = "once" | "always" | "deny";
export type DeriveState = {
  /** Set while the run waits for an answer. */
  pending?: Permission;
  status: "running" | "done" | "failed" | "stopped"; web: string; startedAt: string; finishedAt?: string;
  steps: DeriveStep[]; log: LogLine[]; slices: SliceInfo[]; dropped: { slice: string; id: string; reason: string }[];
  /** How the recorded specs were dealt with: approved by default, or held for a named person. */
  approval?: { mode: "auto" | "hold"; approved: number; heldBack: { slice: string; id: string; reason: string }[] };
};

/** Lets a person stop a run: set `stopped`, then call `onStop` (the run sets it once the app is up, to close the app and break any call in flight). */
export type DeriveControl = { stopped: boolean; onStop?: () => void };
export type CallLog = { service: string; host: string; method: string; path: string };
export type App = {
  target: ObserveTarget; close(): Promise<void>;
  /** The stand-in services, when the run has any. */
  services?: { discovered(): CallLog[]; unmatched(): CallLog[]; drainCalls(): string[] };
  /** Hosts the app tried to reach over something other than a web request, which a stand-in cannot answer. */
  web?: { blocked(): string[] };
};
export type DeriveDeps = {
  boot?: (m: Manifest) => Promise<App>;
  explore?: (t: ObserveTarget, o: ExploreOptions) => Promise<ExploreResult>;
  record?: (t: ObserveTarget, j: { id: string; as: string; steps: unknown[] }, fixture: string) => Promise<Spec>;
  onUpdate?: (s: DeriveState) => void;
  /** Tests: pretend the app's packages are (not) installed. Default: look for node_modules in the manifest's root. */
  needsInstall?: boolean;
  /** The person already said "always" for this project, so installing needs no question. */
  installAllowed?: boolean;
  /** Asks a person before doing something (a chat or a screen can show the question and wait). Without it, nothing is installed. */
  ask?: (p: Permission) => Promise<Answer>;
  /** Installs the app's packages in this folder. Without it, the run tells the person to do it themselves. */
  install?: (folder: string, o: { onProgress: (text: string) => void; control?: DeriveControl }) => Promise<{ ok: true } | { ok: false; message: string }>;
  /** The person chose "always": remember it for this project. */
  onAlways?: () => void;
  /** The project this run is for. Its slices are planned under generated/<projectId>/<slice> and gated as "<projectId>/<slice>". */
  projectId?: string;
  /** Journeys to propose per slice. Default 6: a whole-app exploration on a small machine took over 12 minutes for one slice at 12. */
  maxJourneys?: number;
  control?: DeriveControl;
  /** Keep recorded specs waiting for a named person. Default: they are approved automatically (approve by default). */
  holdForApproval?: boolean;
  /** Writes a manifest when the app has none (an AI tool drafts it, then it is checked for real). Left out: no drafting. */
  draftManifest?: (home: string, web: string, o: { onProgress: (text: string) => void; control?: DeriveControl; /** The app's own pages with no parameters, for the check to open. */ routes?: string[] }) => Promise<DraftResult>;
};

const stateFile = (home: string) => path.join(path.resolve(home), "derive", "state.json");
export function readDerive(home: string): DeriveState | null {
  try { return JSON.parse(readFileSync(stateFile(home), "utf8")) as DeriveState; } catch { return null; }
}

const DB_HINTS = /^(drizzle-orm|prisma|@prisma\/client|@supabase\/supabase-js|pg|postgres|mysql2?|mongoose|mongodb|next-auth|better-auth|@clerk\/nextjs|lucia|jose)$/;
function readiness(web: string): string {
  const found: string[] = [], env: string[] = [];
  try { const p = JSON.parse(readFileSync(path.join(web, "package.json"), "utf8")); found.push(...Object.keys({ ...p.dependencies, ...p.devDependencies }).filter((k) => DB_HINTS.test(k))); } catch { /* no package.json */ }
  for (const f of [".env.example", ".env.sample", ".env.template"]) {
    try { env.push(...readFileSync(path.join(web, f), "utf8").split("\n").map((l) => /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(l)?.[1]).filter((x): x is string => !!x)); break; } catch { /* next */ }
  }
  return `Specs come from watching the app run, and the app has no manifest yet. A manifest says where it lives, how its database is built and seeded, and how a person signs in. ` +
    (found.length ? `Looks like it uses: ${found.join(", ")}. ` : "") + (env.length ? `It reads: ${env.join(", ")}. ` : "") +
    `Save one as <home>/manifest.json (or counterpart.manifest.json in the app) and press Start again. phase7/day0-saas/manifest.json is a worked example.`;
}

const sliceOf = (route: string) => route.split("/").filter(Boolean)[0]?.replace(/[\[\]]/g, "").replace(/[^A-Za-z0-9_-]+/g, "-") || "home";

export async function derive(home: string, web: string, deps: DeriveDeps = {}): Promise<DeriveState> {
  home = path.resolve(home);
  const st: DeriveState = {
    status: "running", web, startedAt: new Date().toISOString(),
    steps: [
      { id: "slices", label: "Read the screens and group them into slices", state: "waiting", detail: "" },
      { id: "plan", label: "Plan the build tasks for each slice", state: "waiting", detail: "" },
      { id: "explore", label: "Start the app and propose user journeys", state: "waiting", detail: "" },
      { id: "record", label: "Record each journey twice; keep the ones that agree as specs", state: "waiting", detail: "" },
    ],
    log: [], slices: [], dropped: [],
  };
  const step = (id: StepId) => st.steps.find((s) => s.id === id)!;
  const push = () => { mkdirSync(path.dirname(stateFile(home)), { recursive: true }); writeFileSync(stateFile(home), JSON.stringify(st, null, 2) + "\n"); deps.onUpdate?.(structuredClone(st)); };
  const say = (text: string) => { st.log.push({ at: new Date().toISOString(), text }); if (st.log.length > 300) st.log.splice(0, st.log.length - 300); };
  const set = (id: StepId, state: StepState, detail = "") => {
    const s = step(id), now = new Date().toISOString();
    if (state === "running" && !s.startedAt) s.startedAt = now;
    if ((state === "done" || state === "failed") && !s.startedAt) s.startedAt = now;
    if (state === "done" || state === "failed") s.finishedAt = now;
    if (s.state !== state || s.detail !== detail) say(`${s.label}: ${state}${detail ? " - " + detail : ""}`);
    s.state = state; s.detail = detail; push();
  };
  const count = (id: StepId, done: number, total: number) => { const s = step(id); s.done = done; s.total = total; push(); };
  const fail = (id: StepId, e: unknown) => { set(id, "failed", (e as Error).message ?? String(e)); st.status = "failed"; st.finishedAt = new Date().toISOString(); push(); return st; };
  const stopped = () => deps.control?.stopped === true;
  /** Ends the run as stopped: the step in progress and the ones not reached are marked as not done, and the specs already kept stay. */
  const finishStopped = () => {
    for (const x of st.steps) if (x.state === "running" || x.state === "waiting") { x.state = "skipped"; x.detail = "Stopped by you."; x.finishedAt = new Date().toISOString(); }
    say("Stopped by you."); st.status = "stopped"; st.finishedAt = new Date().toISOString(); push(); return st;
  };
  push();
  if (stopped()) return finishStopped();

  // 1. slices
  set("slices", "running");
  let screens: ReturnType<typeof inventory>;
  try {
    screens = inventory(web);
    if (!screens.length) throw new Error(`No screens found in ${web}. Is app/ a Next.js app router folder with page files?`);
    const by = new Map<string, string[]>();
    for (const s of screens) by.set(sliceOf(s.route), [...(by.get(sliceOf(s.route)) ?? []), s.route]);
    st.slices = [...by].map(([name, routes]) => ({ name, routes, proposals: 0, specs: 0 }));
    mkdirSync(path.join(home, "derive"), { recursive: true });
    writeFileSync(path.join(home, "derive", "slices.json"), JSON.stringify(st.slices.map(({ name, routes }) => ({ name, routes })), null, 2) + "\n");
    set("slices", "done", `${screens.length} screens in ${st.slices.length} slices`);
  } catch (e) { return fail("slices", e); }

  if (stopped()) return finishStopped();
  // 2. plan
  set("plan", "running"); count("plan", 0, st.slices.length);
  try {
    for (const sl of st.slices) {
      const scr = screens.filter((s) => sl.routes.includes(s.route));
      const dir = path.join(home, "slices", sl.name);
      const rel = deps.projectId ? `generated/${deps.projectId}/${sl.name}` : `generated/${sl.name}`;
      const gateSlice = deps.projectId ? `${deps.projectId}/${sl.name}` : undefined;
      const appBacked = gateSlice && detectStack(web).supported ? { manifest: path.join(home, "manifest.json") } : undefined;
      const plan = planSlice({ slice: sl.name, screens: scr, journeys: [], webRoot: web, dir: rel, ...(gateSlice ? { gateSlice } : {}), ...(appBacked ? { appBacked } : {}) });
      mkdirSync(dir, { recursive: true });
      if (!appBacked) rmSync(path.join(dir, "app-backed.json"), { force: true });
      if (appBacked) writeFileSync(path.join(dir, "app-backed.json"), JSON.stringify({ manifest: appBacked.manifest, gatesCmd: `npx tsx scripts/gates-app.ts ${gateSlice} --dir ${rel} --manifest ${appBacked.manifest} --specs specs` }, null, 2) + "\n");
      plan.waves.forEach((w, i) => writeFileSync(path.join(dir, `tasks-wave${i + 1}.json`), JSON.stringify(w, null, 2) + "\n"));
      count("plan", st.slices.indexOf(sl) + 1, st.slices.length);
    }
    set("plan", "done", `task files written under ${path.join(home, "slices")}`);
  } catch (e) { return fail("plan", e); }

  /** Makes sure the app's packages are installed, asking first when they are not. Returns what went wrong, or null. */
  const ensureInstalled = async (id: StepId, folder: string): Promise<string | null> => {
    const root = path.resolve(folder);
    if (!(deps.needsInstall ?? !existsSync(path.join(root, "node_modules")))) return null;
    if (!deps.install) return `The app's packages are not installed in ${root}. Run the install command there yourself (for example "pnpm install"), then press Start again.`;
    const plan = planInstall(root);
    if (!deps.installAllowed) {
      const req: Permission = {
        id: Math.random().toString(36).slice(2), kind: "install", title: "Install the app's packages?",
        detail: "To start the app, the factory has to install its packages. This runs the command below in the app's folder. As on your own machine, that runs install scripts that come with the app's dependencies. It takes a few minutes and about 1 GB of disk.",
        command: plan.display, folder: root,
      };
      st.pending = req; set(id, "running", "Waiting for your permission to install the app's packages"); push();
      const a = deps.ask ? await deps.ask(req) : "deny";
      delete st.pending; push();
      if (stopped()) return null;
      if (a === "deny") return "Installing the app's packages was not allowed, so the app cannot be started. Press Start again and allow it, or install them yourself.";
      if (a === "always") deps.onAlways?.();
    }
    set(id, "running", "Installing the app's packages (this can take several minutes)");
    const r = await deps.install(root, { onProgress: (t) => set(id, "running", t), ...(deps.control ? { control: deps.control } : {}) });
    return r.ok ? null : r.message;
  };

  if (stopped()) return finishStopped();
  // 3. explore: needs the app running, so needs a manifest
  const findManifest = () => [path.join(home, "manifest.json"), path.join(web, "counterpart.manifest.json")].find(existsSync);
  let mfile = findManifest();
  let noManifestWhy: string | null = null;
  if (!mfile && deps.draftManifest) {
    st.steps.splice(st.steps.findIndex((x) => x.id === "explore"), 0, { id: "manifest", label: "Write a manifest for the app (none was found)", state: "waiting", detail: "" });
    set("manifest", "running", "starting");
    if (detectStack(web).supported) {
      const why = await ensureInstalled("manifest", web);
      if (stopped()) return finishStopped();
      if (why) { set("manifest", "failed", why); set("explore", "skipped", "No manifest could be written (see the step above)."); set("record", "skipped", "Needs the journeys from the step before."); st.status = "failed"; st.finishedAt = new Date().toISOString(); push(); return st; }
    }
    const r = await deps.draftManifest(home, web, { routes: st.slices.flatMap((x) => x.routes).filter((x) => !x.includes("[")).slice(0, 20), onProgress: (t) => set("manifest", "running", t), ...(deps.control ? { control: deps.control } : {}) });
    if (r.status === "stopped" || stopped()) return finishStopped();
    if (r.status === "verified") { set("manifest", "done", `Wrote a manifest and checked it by starting the app and signing in (${r.rounds} ${r.rounds === 1 ? "round" : "rounds"}).`); mfile = findManifest(); }
    else if (r.status === "unsupported") { set("manifest", "skipped", r.reason); noManifestWhy = "Needs a manifest, and one cannot be written for this app (see the step above)."; }
    else if (r.status === "unverified") { set("manifest", "failed", `The agent tried ${r.rounds} times but the manifest never worked, so it was not used. The last draft is kept at ${r.path}. Problems: ${r.problems.join(" | ")}`); noManifestWhy = "The manifest the agent wrote did not work (see the step above)."; }
    else { set("manifest", "failed", r.message); noManifestWhy = "No manifest could be written (see the step above)."; }
  }
  if (!mfile) { set("explore", "skipped", noManifestWhy ?? readiness(web)); set("record", "skipped", "Needs the journeys from the step before."); st.status = "done"; st.finishedAt = new Date().toISOString(); push(); return st; }
  let manifest: Manifest;
  try { manifest = manifestSchema.parse(JSON.parse(readFileSync(mfile, "utf8"))); }
  catch (e) { set("explore", "failed", `The manifest ${mfile} could not be read: ${(e as Error).message.split("\n")[0]}`); st.status = "failed"; st.finishedAt = new Date().toISOString(); push(); return st; }

  const noInstall = await ensureInstalled("explore", manifest.root);
  if (stopped()) return finishStopped();
  if (noInstall) { set("explore", "failed", noInstall); st.status = "failed"; st.finishedAt = new Date().toISOString(); push(); return st; }
  const boot = deps.boot ?? (async (m: Manifest) => (await import("../target/manifest")).bootFromManifest(m));
  const explore = deps.explore ?? (async (t, o) => (await import("../discover/explore")).exploreAppDetailed(t, o));
  const record = deps.record ?? (async (t, j, f) => (await import("../observer/record")).recordJourney(t, j as never, f));
  let app: App | null = null; let appClosed = false;
  const closeApp = async () => { if (appClosed || !app) return; appClosed = true; await app.close().catch(() => undefined); };
  try {
    set("explore", "running", "starting the app (the first start can take a minute)");
    app = await boot(manifest);
    if (deps.control) deps.control.onStop = () => { void closeApp(); };
    if (stopped()) return finishStopped();
    const as = manifest.people[0]!.slug;
    const proposals = new Map<string, { id: string; as: string; steps: unknown[] }[]>();
    count("explore", 0, st.slices.length);
    for (const sl of st.slices) {
      if (stopped()) return finishStopped();
      const start = sl.routes.filter((r) => !r.includes("[")).slice(0, 5);
      if (!start.length) { set("explore", "running", `${sl.name}: only screens with a parameter, nothing to start from`); count("explore", st.slices.indexOf(sl) + 1, st.slices.length); continue; }
      set("explore", "running", `exploring ${sl.name}`);
      const r = await explore(app.target, { as, start, maxJourneys: deps.maxJourneys ?? 6, maxRoutes: 3 });
      const journeys = r.proposals.map((p) => p.journey as unknown as { id: string; as: string; steps: unknown[] });
      proposals.set(sl.name, journeys); sl.proposals = journeys.length;
      const dir = path.join(home, "slices", sl.name); mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "journeys-proposed.json"), JSON.stringify(journeys, null, 2) + "\n");
      for (const d of r.dropped) st.dropped.push({ slice: sl.name, id: d.id, reason: d.reason });
      say(`${sl.name}: ${journeys.length} journeys proposed`);
      count("explore", st.slices.indexOf(sl) + 1, st.slices.length);
    }
    set("explore", "done", `${[...proposals.values()].flat().length} journeys proposed`);

    const totalJ = [...proposals.values()].reduce((n, l) => n + l.length, 0); let doneJ = 0;
    set("record", "running"); count("record", 0, totalJ);
    for (const sl of st.slices) {
      for (const j of proposals.get(sl.name) ?? []) {
        if (stopped()) return finishStopped();
        set("record", "running", `${sl.name}: ${j.id}`);
        try {
          app.services?.drainCalls();
          const a = await record(app.target, j, manifest.name), b = await record(app.target, j, manifest.name);
          const standIns = app.services?.drainCalls() ?? [];
          if (JSON.stringify(a) !== JSON.stringify(b)) { st.dropped.push({ slice: sl.name, id: j.id, reason: "The two recordings disagree, so it is not repeatable." }); say(`${j.id}: dropped, the two recordings disagree`); continue; }
          const dir = path.join(home, "slices", sl.name, "specs-proposed"); mkdirSync(dir, { recursive: true });
          writeFileSync(path.join(dir, `${j.id}.spec.json`), JSON.stringify(standIns.length ? { ...a, standIns } : a, null, 2) + "\n"); sl.specs++;
          say(`${j.id}: kept as a proposed spec`);
        } catch (e) { st.dropped.push({ slice: sl.name, id: j.id, reason: `Could not record: ${(e as Error).message.split("\n")[0]}` }); say(`${j.id}: could not record`); }
        finally { count("record", ++doneJ, totalJ); }
      }
    }
    const kept = st.slices.reduce((n, s) => n + s.specs, 0);
    if (deps.holdForApproval) {
      st.approval = { mode: "hold", approved: 0, heldBack: [] };
      set("record", "done", `${kept} specs kept as proposals, ${st.dropped.length} dropped. A named person approves them with scripts/approve-slice.ts.`);
    } else {
      const a = autoApprove({ home });
      st.approval = { mode: "auto", approved: a.approved, heldBack: a.heldBack };
      const held = a.heldBack.length ? `, ${a.heldBack.length} held back for a person (${a.heldBack.map((h) => h.id).join(", ")})` : "";
      say(`${a.approved} specs approved automatically${held}`);
      set("record", "done", `${kept} specs recorded, ${st.dropped.length} dropped; ${a.approved} approved automatically${held}.`);
    }
    st.status = "done"; st.finishedAt = new Date().toISOString(); push();
    return st;
  } catch (e) {
    if (stopped()) return finishStopped();
    const running = st.steps.find((s) => s.state === "running")?.id ?? "explore";
    return fail(running, e);
  } finally { await closeApp(); }
}
