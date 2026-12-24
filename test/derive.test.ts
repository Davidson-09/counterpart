import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { derive, readDerive, type DeriveDeps, type DeriveState } from "../src/derivation/derive";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "dv-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A tiny Next.js app: home, two dashboard screens (one with a parameter) and settings. */
function tinyApp(extra: Record<string, string> = {}) {
  const d = tmp();
  const page = (rel: string, body = "export default function P() { return <main>x</main>; }\n") => { mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); writeFileSync(path.join(d, rel), body); };
  page("app/page.tsx"); page("app/dashboard/page.tsx"); page("app/dashboard/[id]/page.tsx"); page("app/settings/page.tsx");
  writeFileSync(path.join(d, "package.json"), JSON.stringify({ dependencies: { next: "15", "drizzle-orm": "1", "pg": "8" }, ...extra }));
  writeFileSync(path.join(d, ".env.example"), "POSTGRES_URL=\nAUTH_SECRET=\n");
  return d;
}
const manifest = (root: string) => ({ name: "tiny", root, fixedNow: "2026-06-15T10:00:00.000Z", env: {}, database: { name: "app", migrations: [], seed: [], tables: [{ name: "t", key: "id" }] }, login: { path: "/sign-in", emailLabel: "Email", passwordLabel: "Password", button: "Sign in", landsOn: "/dashboard" }, people: [{ slug: "ada", email: "a@x.com", password: "pw" }] });

describe("derive: slices and the plan (no running app needed)", () => {
  it("groups the screens into slices, writes the slice list and a task plan per slice, and says specs need a manifest", async () => {
    const home = tmp(), web = tinyApp();
    const seen: DeriveState[] = [];
    const s = await derive(home, web, { onUpdate: (x) => seen.push(structuredClone(x)) });
    expect(s.status).toBe("done");
    expect(s.slices.map((x) => x.name).sort()).toEqual(["dashboard", "home", "settings"]);
    expect(s.slices.find((x) => x.name === "dashboard")!.routes.sort()).toEqual(["/dashboard", "/dashboard/[id]"]);
    expect(existsSync(path.join(home, "derive", "slices.json"))).toBe(true);
    expect(existsSync(path.join(home, "slices", "dashboard"))).toBe(true);
    const by = Object.fromEntries(s.steps.map((x) => [x.id, x]));
    expect(by.slices!.state).toBe("done");
    expect(by.plan!.state).toBe("done");
    expect(by.explore!.state).toBe("skipped");
    expect(by.explore!.detail).toMatch(/manifest/i);
    expect(by.explore!.detail).toMatch(/drizzle/i);
    expect(by.explore!.detail).toMatch(/POSTGRES_URL/);
    expect(seen.some((x) => x.steps.find((y) => y.id === "slices")!.state === "running")).toBe(true);
    expect(readDerive(home)!.status).toBe("done");
  });
  it("an app with no screens fails plainly at the first step", async () => {
    const home = tmp(), web = tmp(); mkdirSync(path.join(web, "app"));
    const s = await derive(home, web, {});
    expect(s.status).toBe("failed");
    expect(s.steps[0]!.state).toBe("failed");
    expect(s.steps[0]!.detail).toMatch(/no screens/i);
  });
});

describe("derive: the plan is something the agent and the gates can use", () => {
  it("every task may change only short paths inside generated/<project>/<slice>, and the brief names the slice the gates know", async () => {
    const home = tmp(), web = tinyApp();
    await derive(home, web, { projectId: "shop" });
    const w2: { id: string; paths: string[]; brief: string }[] = JSON.parse(readFileSync(path.join(home, "slices", "dashboard", "tasks-wave2.json"), "utf8"));
    const w1: { id: string; paths: string[]; brief: string }[] = JSON.parse(readFileSync(path.join(home, "slices", "dashboard", "tasks-wave1.json"), "utf8"));
    for (const t of [...w1, ...w2]) for (const p of t.paths.filter((x) => x.startsWith("generated/") || path.isAbsolute(x))) {
      expect(path.isAbsolute(p), p).toBe(false);
      expect(p.startsWith("generated/shop/dashboard/"), p).toBe(true);
    }
    expect(w1[0]!.paths).toContain("generated/shop/dashboard/slice.json");
    expect(w2[0]!.brief).toContain("scripts/gates.ts shop/dashboard");
    expect(w2[0]!.id).toMatch(/^dashboard-/);
  });
  it("without a project id (an older single-project home) it still plans, under generated/<slice>", async () => {
    const home = tmp(), web = tinyApp();
    const s = await derive(home, web, {});
    expect(s.status).toBe("done");
  });
});

describe("derive: progress you can watch", () => {
  it("every step that ran has a start and end time, and the plan counts its slices", async () => {
    const home = tmp(), web = tinyApp();
    const s = await derive(home, web, {});
    for (const id of ["slices", "plan"] as const) {
      const x = s.steps.find((y) => y.id === id)!;
      expect(Date.parse(x.startedAt!)).toBeLessThanOrEqual(Date.parse(x.finishedAt!));
    }
    expect(s.steps.find((x) => x.id === "plan")).toMatchObject({ done: 3, total: 3 });
    expect(s.steps.find((x) => x.id === "explore")!.startedAt).toBeUndefined();
  });
  it("a log of what happened is kept, with times, and never grows without limit", async () => {
    const home = tmp(), web = tinyApp();
    const s = await derive(home, web, {});
    expect(s.log.some((l) => /3 screens? .*slices|4 screens/.test(l.text) || /slices/.test(l.text))).toBe(true);
    expect(s.log.every((l) => !Number.isNaN(Date.parse(l.at)))).toBe(true);
    expect(s.log.length).toBeLessThanOrEqual(300);
  });
  it("exploring counts slices and recording counts journeys, as they go", async () => {
    const home = tmp(), web = tinyApp(), snaps: DeriveState[] = [];
    writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
    const spec = (id: string) => ({ version: 1, id, given: {}, when: [], then: { steps: [] } });
    const s = await derive(home, web, {
      needsInstall: false, onUpdate: (x) => snaps.push(structuredClone(x)),
      boot: async () => ({ target: {} as never, close: async () => {} }),
      explore: async (_t, o) => ({ proposals: [1, 2].map((n) => ({ journey: { id: `${o.start[0]!.slice(1) || "home"}-${n}`, as: o.as, steps: [] }, kind: "open" as const, why: "", mutating: false })), dropped: [] }),
      record: async (_t, j) => spec(j.id) as never,
    });
    expect(s.steps.find((x) => x.id === "explore")).toMatchObject({ done: 3, total: 3 });
    expect(s.steps.find((x) => x.id === "record")).toMatchObject({ done: 6, total: 6 });
    const recordDone = snaps.map((x) => x.steps.find((y) => y.id === "record")!.done ?? 0);
    expect(recordDone).toEqual([...recordDone].sort((a, b) => a - b));
    expect(new Set(recordDone).size).toBeGreaterThan(3);
    expect(s.log.some((l) => /dashboard-1/.test(l.text))).toBe(true);
  });
});

describe("derive: specs from the running app (with a manifest)", () => {
  const spec = (id: string, extra = "") => ({ version: 1, id, given: { fixture: "tiny", now: "n", as: "ada" }, when: [], then: { steps: [], x: extra } });
  const deps = (log: string[], over: Partial<DeriveDeps> = {}): DeriveDeps => ({
    needsInstall: false,
    boot: async () => ({ target: { name: "fake" } as never, close: async () => { log.push("closed"); } }),
    explore: async (_t, o) => { log.push(`explore ${o.as} ${o.start.join(",")}`); return { proposals: [{ journey: { id: `${o.start[0]!.slice(1) || "home"}-open`, as: o.as, steps: [] }, kind: "open", why: "w", mutating: false }], dropped: [] }; },
    record: async (_t, j) => { log.push(`record ${j.id}`); return spec(j.id) as never; },
    ...over,
  });

  it("starts the app, proposes journeys per slice, records each twice, keeps those that agree, and closes the app", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = [];
    writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
    const s = await derive(home, web, deps(log));
    expect(s.status).toBe("done");
    expect(log.filter((l) => l.startsWith("explore")).length).toBe(3);
    expect(log.filter((l) => l === "record dashboard-open")).toHaveLength(2);
    expect(log.at(-1)).toBe("closed");
    expect(log[0]).toMatch(/^explore ada \//);
    const d = path.join(home, "slices", "dashboard");
    expect(JSON.parse(readFileSync(path.join(d, "journeys-proposed.json"), "utf8"))).toHaveLength(1);
    expect(existsSync(path.join(d, "specs-proposed", "dashboard-open.spec.json"))).toBe(true);
    expect(s.slices.find((x) => x.name === "dashboard")).toMatchObject({ proposals: 1, specs: 1 });
    expect(s.steps.find((x) => x.id === "record")!.state).toBe("done");
  });
  it("drops a journey whose two recordings disagree, and says so", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = []; let n = 0;
    writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
    const s = await derive(home, web, deps(log, { record: async (_t, j) => spec(j.id, String(n++)) as never }));
    expect(s.status).toBe("done");
    expect(s.slices.every((x) => x.specs === 0)).toBe(true);
    expect(s.dropped.length).toBe(3);
    expect(s.dropped[0]!.reason).toMatch(/two recordings/i);
  });
  it("a failure while exploring stops the run, says why, keeps the earlier results, and still closes the app", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = [];
    writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
    const s = await derive(home, web, deps(log, { explore: async () => { throw new Error("the app would not start"); } }));
    expect(s.status).toBe("failed");
    expect(s.steps.find((x) => x.id === "explore")!).toMatchObject({ state: "failed", detail: expect.stringMatching(/would not start/) });
    expect(s.steps.find((x) => x.id === "plan")!.state).toBe("done");
    expect(log).toContain("closed");
  });
  it("an app whose packages are not installed is reported plainly before anything starts", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = [];
    writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
    const s = await derive(home, web, { ...deps(log), needsInstall: true });
    expect(s.steps.find((x) => x.id === "explore")!).toMatchObject({ state: "failed", detail: expect.stringMatching(/install/i) });
    expect(log).toEqual([]);
  });
  it("a manifest that cannot be read is reported, not crashed on", async () => {
    const home = tmp(), web = tinyApp();
    writeFileSync(path.join(home, "manifest.json"), "{not json");
    const s = await derive(home, web, deps([]));
    expect(s.steps.find((x) => x.id === "explore")!.state).toBe("failed");
    expect(s.steps.find((x) => x.id === "explore")!.detail).toMatch(/manifest/i);
  });
});

describe("derive: can be stopped", () => {
  const mf = (home: string, web: string) => writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
  const base = (over: Partial<DeriveDeps> = {}): DeriveDeps => ({
    needsInstall: false,
    boot: async () => ({ target: {} as never, close: async () => {} }),
    explore: async (_t, o) => ({ proposals: [{ journey: { id: `${o.start[0]!.slice(1) || "home"}-open`, as: o.as, steps: [] }, kind: "open", why: "w", mutating: false }], dropped: [] }),
    record: async (_t, j) => ({ version: 1, id: j.id, given: { fixture: "tiny", now: "n", as: "ada" }, when: [], then: { steps: [] } }) as never,
    ...over,
  });
  it("a stop asked for while exploring ends the run as stopped, closes the app, and records nothing more", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = []; mf(home, web);
    const control: { stopped: boolean; onStop?: () => void } = { stopped: false };
    let release: () => void = () => {};
    const s = derive(home, web, base({
      control,
      boot: async () => ({ target: {} as never, close: async () => { log.push("closed"); release(); } }),
      explore: () => new Promise((_r, rej) => { release = () => rej(new Error("browser closed")); log.push("exploring"); }),
      record: async () => { log.push("recorded"); return {} as never; },
    }));
    for (let i = 0; i < 100 && !log.includes("exploring"); i++) await new Promise((r) => setTimeout(r, 10));
    control.stopped = true; control.onStop?.();
    const r = await s;
    expect(r.status).toBe("stopped");
    expect(log).toEqual(["exploring", "closed"]);
    expect(r.steps.find((x) => x.id === "explore")!.detail).toMatch(/stopped/i);
    expect(readDerive(home)!.status).toBe("stopped");
  });
  it("a stop asked for while recording keeps the specs already kept and records no more journeys", async () => {
    const home = tmp(), web = tinyApp(), recorded: string[] = []; mf(home, web);
    const control: { stopped: boolean; onStop?: () => void } = { stopped: false };
    const s = await derive(home, web, base({ control, record: async (_t, j) => { recorded.push(j.id); if (recorded.length === 2) control.stopped = true; return { version: 1, id: j.id, given: { fixture: "tiny", now: "n", as: "ada" }, when: [], then: { steps: [] } } as never; } }));
    expect(s.status).toBe("stopped");
    expect(recorded).toHaveLength(2);
    expect(s.slices.reduce((n, x) => n + x.specs, 0)).toBe(1);
  });
  it("a stop asked for before the app starts ends the run without booting it", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = []; mf(home, web);
    const s = await derive(home, web, base({ control: { stopped: true }, boot: async () => { log.push("booted"); return { target: {} as never, close: async () => {} }; } }));
    expect(s.status).toBe("stopped"); expect(log).toEqual([]);
  });
});

describe("derive: writing the manifest when there is none", () => {
  const spec = (id: string) => ({ version: 1, id, given: { fixture: "tiny", now: "n", as: "ada" }, when: [], then: { steps: [] } }) as never;
  const live = (log: string[]): DeriveDeps => ({
    needsInstall: false,
    boot: async () => ({ target: {} as never, close: async () => { log.push("closed"); } }),
    explore: async (_t, o) => ({ proposals: [{ journey: { id: `${o.start[0]!.slice(1) || "home"}-open`, as: o.as, steps: [] }, kind: "open", why: "w", mutating: false }], dropped: [] }),
    record: async (_t, j) => spec(j.id),
  });
  it("a verified draft is used straight away: explore and record run on it, and the step says so", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = [];
    const s = await derive(home, web, { ...live(log), draftManifest: async (h, w, o) => { o.onProgress?.("The agent is reading the app"); writeFileSync(path.join(h, "manifest.json"), JSON.stringify(manifest(w))); return { status: "verified", path: path.join(h, "manifest.json"), rounds: 2 }; } });
    const m = s.steps.find((x) => x.id === "manifest")!;
    expect(s.steps.map((x) => x.id)).toEqual(["slices", "plan", "manifest", "explore", "record"]);
    expect(m.state).toBe("done"); expect(m.detail).toMatch(/2 rounds|round/i);
    expect(s.steps.find((x) => x.id === "record")!.state).toBe("done");
    expect(s.slices.reduce((n, x) => n + x.specs, 0)).toBeGreaterThan(0);
    expect(s.log.some((l) => /reading the app/.test(l.text))).toBe(true);
  });
  it("an app a manifest cannot describe is skipped with the reason, and the plan is still made", async () => {
    const home = tmp(), web = tinyApp();
    const s = await derive(home, web, { ...live([]), draftManifest: async () => ({ status: "unsupported", reason: "This app talks to Supabase." }) });
    expect(s.status).toBe("done");
    expect(s.steps.find((x) => x.id === "manifest")).toMatchObject({ state: "skipped", detail: "This app talks to Supabase." });
    expect(s.steps.find((x) => x.id === "explore")!.state).toBe("skipped");
    expect(existsSync(path.join(home, "slices", "dashboard", "tasks-wave1.json"))).toBe(true);
  });
  it("a draft that never passed is reported with its problems and is not used", async () => {
    const home = tmp(), web = tinyApp(), log: string[] = [];
    const s = await derive(home, web, { ...live(log), draftManifest: async () => ({ status: "unverified", path: "/h/manifest.draft.json", problems: ["Signing in as ada failed: no password box."], rounds: 3 }) });
    const m = s.steps.find((x) => x.id === "manifest")!;
    expect(m.state).toBe("failed"); expect(m.detail).toMatch(/3/); expect(m.detail).toMatch(/Signing in as ada failed/); expect(m.detail).toMatch(/manifest\.draft\.json/);
    expect(log).toEqual([]); expect(s.status).toBe("done");
  });
  it("a failed agent is shown as a failed step; an existing manifest means the agent is never asked", async () => {
    const home = tmp(), web = tinyApp(); let asked = 0;
    const s = await derive(home, web, { ...live([]), draftManifest: async () => ({ status: "failed", message: "The agent could not run: claude: command not found" }) });
    expect(s.steps.find((x) => x.id === "manifest")).toMatchObject({ state: "failed", detail: expect.stringMatching(/command not found/) });
    const home2 = tmp(); writeFileSync(path.join(home2, "manifest.json"), JSON.stringify(manifest(web)));
    const s2 = await derive(home2, web, { ...live([]), draftManifest: async () => { asked++; return { status: "stopped" }; } });
    expect(asked).toBe(0); expect(s2.steps.some((x) => x.id === "manifest")).toBe(false);
  });
  it("a stop during drafting ends the run as stopped", async () => {
    const home = tmp(), web = tinyApp();
    const s = await derive(home, web, { ...live([]), control: { stopped: false }, draftManifest: async (_h, _w, o) => { o.control!.stopped = true; return { status: "stopped" }; } });
    expect(s.status).toBe("stopped"); expect(s.steps.find((x) => x.id === "manifest")!.detail).toMatch(/stopped/i);
  });
});

describe("derive: plans for an app that runs on its own Postgres database", () => {
  const dbApp = () => {
    const d = tinyApp();
    mkdirSync(path.join(d, "lib/db/migrations"), { recursive: true }); writeFileSync(path.join(d, "lib/db/migrations/0000_a.sql"), "CREATE TABLE t();");
    mkdirSync(path.join(d, "app/sign-in"), { recursive: true }); writeFileSync(path.join(d, "app/sign-in/page.tsx"), '<input type="password" name="password" />');
    return d;
  };
  it("writes the real-app brief and a marker the convert step reads, pointing at the project's manifest", async () => {
    const home = tmp(), web = dbApp();
    const s = await derive(home, web, { projectId: "shop" });
    expect(s.status).toBe("done");
    const wave1 = JSON.parse(readFileSync(path.join(home, "slices", "dashboard", "tasks-wave1.json"), "utf8"));
    expect(wave1[0].brief).not.toMatch(/fixtures\.json|supabase-stub/);
    expect(wave1[0].paths.some((p: string) => p.endsWith("/bindings.json"))).toBe(true);
    const marker = JSON.parse(readFileSync(path.join(home, "slices", "dashboard", "app-backed.json"), "utf8"));
    expect(marker.manifest).toBe(path.join(home, "manifest.json"));
    expect(marker.gatesCmd).toBe(`npx tsx scripts/gates-app.ts shop/dashboard --dir generated/shop/dashboard --manifest ${path.join(home, "manifest.json")} --specs specs`);
  });
  it("an app the manifest cannot describe keeps the ordinary plan and has no marker", async () => {
    const home = tmp(), web = tinyApp();
    await derive(home, web, { projectId: "shop" });
    expect(existsSync(path.join(home, "slices", "dashboard", "app-backed.json"))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(home, "slices", "dashboard", "tasks-wave1.json"), "utf8"))[0].brief).toContain("fixtures.json");
  });
});

describe("derive: specs say which made-up services they relied on", () => {
  it("writes the stand-ins a journey really called into its spec, and none for a journey that called none", async () => {
    const home = tmp(), web = tinyApp();
    writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
    let calling = false;
    const s = await derive(home, web, {
      needsInstall: false,
      boot: async () => ({ target: {} as never, close: async () => {}, services: { discovered: () => [], unmatched: () => [], drainCalls: () => { const r = calling ? ["stripe"] : []; calling = false; return r; } } }),
      explore: async (_t, o) => ({ proposals: o.start.includes("/dashboard") ? [{ kind: "open", why: "x", mutating: false, journey: { id: "dashboard.open.1", as: "ada", steps: [] } }] as never : [{ kind: "open", why: "x", mutating: false, journey: { id: "home.open.1", as: "ada", steps: [] } }] as never, dropped: [] }),
      record: async (_t, j) => { if (j.id === "dashboard.open.1") calling = true; return { version: 1, id: j.id, given: { fixture: "tiny", now: "n", as: "ada" }, when: [], then: { version: 1, id: j.id, steps: [] }, dynamic: [] } as never; },
    });
    expect(s.status).toBe("done");
    const read = (sl: string, id: string) => JSON.parse(readFileSync(path.join(home, "slices", sl, "specs-proposed", `${id}.spec.json`), "utf8"));
    expect(read("dashboard", "dashboard.open.1").standIns).toEqual(["stripe"]);
    expect(read("home", "home.open.1").standIns).toBeUndefined();
  });
});

describe("derive: installing the app's packages on the fly, with permission", () => {
  const withManifest = (home: string, web: string) => writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(web)));
  const ok = { ok: true as const };
  const base = (extra: Record<string, unknown> = {}) => ({
    needsInstall: true,
    boot: async () => ({ target: {} as never, close: async () => {} }),
    explore: async () => ({ proposals: [], dropped: [] }), record: async () => ({}) as never, ...extra,
  });
  it("asks first, showing the exact command and folder; on 'once' it installs, then carries on", async () => {
    const home = tmp(), web = tinyApp(); withManifest(home, web);
    const asked: { command: string; folder: string; kind: string }[] = [], installed: string[] = [], pendingSeen: boolean[] = [];
    const s = await derive(home, web, base({
      onUpdate: (x: DeriveState) => pendingSeen.push(!!x.pending),
      ask: async (p: { command: string; folder: string; kind: string }) => { asked.push(p); return "once"; },
      install: async (w: string) => { installed.push(w); return ok; },
    }) as never);
    expect(asked).toHaveLength(1); expect(asked[0]).toMatchObject({ kind: "install", folder: path.resolve(web) }); expect(asked[0]!.command).toMatch(/install/);
    expect(installed).toEqual([path.resolve(web)]);
    expect(pendingSeen).toContain(true); expect(s.pending).toBeUndefined();
    expect(s.steps.find((x) => x.id === "explore")!.state).toBe("done");
  });
  it("'always' installs and tells the caller to remember it; with that remembered there is no question", async () => {
    const home = tmp(), web = tinyApp(); withManifest(home, web); let remembered = 0, asks = 0;
    await derive(home, web, base({ ask: async () => { asks++; return "always"; }, install: async () => ok, onAlways: () => { remembered++; } }) as never);
    expect([asks, remembered]).toEqual([1, 1]);
    const home2 = tmp(); withManifest(home2, web); asks = 0;
    await derive(home2, web, base({ installAllowed: true, ask: async () => { asks++; return "deny"; }, install: async () => ok }) as never);
    expect(asks).toBe(0);
  });
  it("a refusal installs nothing and says plainly that it was not allowed", async () => {
    const home = tmp(), web = tinyApp(); withManifest(home, web); let ran = 0;
    const s = await derive(home, web, base({ ask: async () => "deny", install: async () => { ran++; return ok; } }) as never);
    expect(ran).toBe(0); expect(s.status).toBe("failed");
    expect(s.steps.find((x) => x.id === "explore")!.detail).toMatch(/not allowed/i);
  });
  it("a failed install fails the step with the reason", async () => {
    const home = tmp(), web = tinyApp(); withManifest(home, web);
    const s = await derive(home, web, base({ installAllowed: true, install: async () => ({ ok: false as const, message: "The install failed (exit code 1). Last lines: boom" }) }) as never);
    expect(s.steps.find((x) => x.id === "explore")!.detail).toMatch(/boom/);
  });
  it("without an installer it keeps the old plain message", async () => {
    const home = tmp(), web = tinyApp(); withManifest(home, web);
    const s = await derive(home, web, base() as never);
    expect(s.steps.find((x) => x.id === "explore")!.detail).toMatch(/not installed.*pnpm install/s);
  });
  it("stopping while it waits for an answer ends the run as stopped", async () => {
    const home = tmp(), web = tinyApp(); withManifest(home, web); const control = { stopped: false };
    const s = await derive(home, web, base({ control, ask: async () => { control.stopped = true; return "deny"; }, install: async () => ok }) as never);
    expect(s.status).toBe("stopped");
  });
  it("when a manifest has to be written first, the question comes before the writing", async () => {
    const home = tmp(), web = tinyApp(); const order: string[] = [];
    mkdirSync(path.join(web, "lib/db/migrations"), { recursive: true }); writeFileSync(path.join(web, "lib/db/migrations/0000_a.sql"), "CREATE TABLE t();");
    mkdirSync(path.join(web, "app/sign-in"), { recursive: true }); writeFileSync(path.join(web, "app/sign-in/page.tsx"), '<input type="password" name="password" />');
    const s = await derive(home, web, base({
      ask: async () => { order.push("ask"); return "once"; }, install: async () => { order.push("install"); return ok; },
      draftManifest: async () => { order.push("draft"); return { status: "failed", message: "stop here" }; },
    }) as never);
    expect(order).toEqual(["ask", "install", "draft"]);
    expect(s.steps.find((x) => x.id === "manifest")!.state).toBe("failed");
  });
});
