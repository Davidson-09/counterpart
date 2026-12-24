import { describe, it, expect } from "vitest";
import { planSlice, screenFileName, pathsOverlap } from "../src/planner/plan";
import type { Screen } from "../src/lens/inventory";

const screen = (route: string, file = "app/x/page.tsx"): Screen => ({ route, file, params: [], client: true, actions: [], reads: [], env: [] });
const j = (id: string, ...routes: string[]) => ({ id, as: "tok-employee", steps: routes.map((route) => ({ do: { kind: "open" as const, route } })) });

const LEAVE = {
  slice: "leave",
  screens: [screen("/leaveapplication", "app/leaveapplication/page.tsx"), screen("/supervisorportal/leave-applications", "app/supervisorportal/leave-applications/page.tsx")],
  journeys: [j("leave.list", "/leaveapplication"), j("leave.create", "/leaveapplication"), j("leave.approve", "/supervisorportal/leave-applications")],
  webRoot: ".work/web-ref",
};

describe("screen file names", () => {
  it.each([
    ["/leaveapplication", "leaveapplication"],
    ["/supervisorportal/leave-applications", "supervisorportal-leave-applications"],
    ["/appraisals/[id]", "appraisals-id"],
    ["/AppraiseYourSupervisor", "appraiseyoursupervisor"],
    ["/", "home"],
  ])("%s -> %s", (route, name) => expect(screenFileName(route)).toBe(name));
});

describe("path overlap", () => {
  it("is equality or one containing the other, and nothing else", () => {
    expect(pathsOverlap("a/b", "a/b")).toBe(true);
    expect(pathsOverlap("a", "a/b/c.ts")).toBe(true);
    expect(pathsOverlap("a/b/c.ts", "a")).toBe(true);
    expect(pathsOverlap("a/b", "a/bc")).toBe(false);
  });
});

describe("planning a slice", () => {
  const plan = planSlice(LEAVE);
  it("puts the shared inputs in the first wave and the screens after them", () => {
    expect(plan.waves).toHaveLength(2);
    expect(plan.waves[0]!.map((t) => t.id)).toEqual(["leave-inputs"]);
    expect(plan.waves[1]!.map((t) => t.id)).toEqual(["leave-screen-leaveapplication", "leave-screen-supervisorportal-leave-applications"]);
  });
  it("gives each screen task exactly one screen file of its own, so tasks in a wave cannot overlap", () => {
    const paths = plan.waves[1]!.flatMap((t) => t.paths);
    expect(new Set(paths).size).toBe(paths.length);
    for (const a of plan.waves[1]!) for (const b of plan.waves[1]!) if (a !== b) for (const p of a.paths) for (const q of b.paths) expect(pathsOverlap(p, q)).toBe(false);
    expect(plan.waves[1]![0]!.paths).toEqual(["phase1/leave/checkpoints/leaveapplication/src/screens/leaveapplication.ts"]);
  });
  it("tells each screen task which specs touch its route", () => {
    expect(plan.waves[1]![0]!.specs).toEqual(["leave.list", "leave.create"]);
    expect(plan.waves[1]![1]!.specs).toEqual(["leave.approve"]);
  });
  it("writes a brief an agent can act on without asking questions", () => {
    const brief = plan.waves[1]![0]!.brief;
    for (const must of ["/leaveapplication", "app/leaveapplication/page.tsx", "leave.list", "ARCHITECTURE", "failing", "ctx.now()", "do not edit"]) expect(brief.toLowerCase()).toContain(must.toLowerCase());
  });
  it("tells the inputs agent what 'done' means and the traps that cost time before", () => {
    const brief = plan.waves[0]![0]!.brief.toLowerCase();
    for (const must of ["x-source", "unhandled", "writes", "notification", "fixtures.json", "contract.openapi.json", "contract-stub.ts", "slice.json", "do not copy", ".env"]) expect(brief, must).toContain(must);
  });
  it("is deterministic", () => {
    expect(JSON.stringify(planSlice(LEAVE))).toBe(JSON.stringify(plan));
  });
  it("refuses a plan whose tasks would overlap", () => {
    const clash = { ...LEAVE, journeys: [], screens: [screen("/a-b"), screen("/a/b")] }; // both would be a-b.ts
    expect(() => planSlice(clash)).toThrow(/overlap/i);
  });
  it("refuses a journey that visits a route nobody owns", () => {
    expect(() => planSlice({ ...LEAVE, journeys: [...LEAVE.journeys, j("stray", "/nowhere")] })).toThrow(/\/nowhere/);
  });
});

describe("planning a slice for the Kotlin app", () => {
  const plan = planSlice({ ...LEAVE, target: "kotlin", dir: "phase1/leave" });
  const tasks = plan.waves.flat();
  it("has one task per screen and no inputs task (the inputs exist already)", () => {
    expect(plan.waves).toHaveLength(1);
    expect(tasks.map((t) => t.id)).toEqual(["leave-kotlin-screen-leaveapplication", "leave-kotlin-screen-supervisorportal-leave-applications"]);
  });
  it("gives each screen one Kotlin file of its own under the Kotlin checkpoints folder", () => {
    expect(tasks.map((t) => t.paths)).toEqual([
      ["phase1/leave/checkpoints-kotlin/leaveapplication/src/screens/Leaveapplication.kt"],
      ["phase1/leave/checkpoints-kotlin/supervisorportal-leave-applications/src/screens/SupervisorportalLeaveApplications.kt"],
    ]);
  });
  it("tells the agent the Kotlin gate command, the route declaration, and not to read the TypeScript screens", () => {
    const b = tasks[0]!.brief;
    expect(b).toContain("npx tsx scripts/gates.ts leave --target kotlin");
    expect(b).toContain('val leaveapplicationRoute = RouteDef("/leaveapplication")');
    expect(b).toMatch(/do not read any TypeScript screen/i);
    expect(b).not.toContain("ctx.track(");
  });
});

describe("planner: an app that runs on its own Postgres database", () => {
  const input = {
    slice: "dashboard", screens: [screen("/dashboard", "app/(dashboard)/dashboard/page.tsx")], journeys: [j("dashboard.open", "/dashboard")],
    webRoot: "/w/saas", dir: "generated/saas/dashboard", gateSlice: "saas/dashboard", appBacked: { manifest: "/h/p/saas/manifest.json" },
  };

  it("does not tell the agent to build fixtures or a Supabase stand-in", () => {
    const plan = planSlice(input);
    const text = plan.waves.flat().map((t) => t.brief).join("\n");
    expect(text).not.toMatch(/fixtures\.json|supabase-stub|bootReference|tok-supervisor/);
  });

  it("first asks for the contract, the bindings, the adapters and the session, and no fixtures", () => {
    const [first] = planSlice(input).waves[0]!;
    expect(first!.paths).toEqual([
      "generated/saas/dashboard/slice.json", "generated/saas/dashboard/contract.openapi.json", "generated/saas/dashboard/bindings.json",
      "generated/saas/dashboard/_adapters.ts", "generated/saas/dashboard/_session.ts",
    ]);
    expect(first!.brief).toContain("phase7/saas-account");
    expect(first!.brief).toContain("/w/saas");
  });

  it("checks each screen against the real app with the project's manifest", () => {
    const [screenTask] = planSlice(input).waves[1]!;
    expect(screenTask!.brief).toContain("npx tsx scripts/gates-app.ts saas/dashboard --dir generated/saas/dashboard --manifest /h/p/saas/manifest.json --specs specs");
    expect(screenTask!.brief).not.toContain("scripts/gates.ts");
  });

  it("keeps the ordinary plan when the app is not marked app-backed", () => {
    const { appBacked: _a, ...plain } = input;
    expect(planSlice(plain).waves[0]![0]!.brief).toContain("fixtures.json");
  });
});
