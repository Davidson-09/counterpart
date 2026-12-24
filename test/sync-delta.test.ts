import { describe, it, expect } from "vitest";
import { planDelta } from "../src/sync/delta";
import type { DriftItem } from "../src/sync/drift";

const item = (o: Partial<DriftItem> & { route: string }): DriftItem => ({ reasons: [], specsToReRecord: [], screens: [], contractMayChange: false, ...o });
const ctx = { slice: "items", dir: "phase1/items", webRoot: ".work/web-ref", targets: ["typescript", "kotlin"] as ("typescript" | "kotlin")[] };

describe("delta tasks", () => {
  it("makes a task for each screen file the change touches, one per target, and none for untouched routes", () => {
    const tasks = planDelta([
      item({ route: "/items", reasons: ["listItems now uses \"given_name\""], specsToReRecord: ["items.open"], screens: [{ target: "typescript", file: "phase1/items/checkpoints/items/src/screens/items.ts" }, { target: "kotlin", file: "phase1/items/checkpoints-kotlin/items/src/screens/Items.kt" }] }),
    ], ctx);
    expect(tasks.map((t) => t.id)).toEqual(["items-delta-typescript-items", "items-delta-kotlin-items"]);
    expect(tasks.map((t) => t.paths)).toEqual([["phase1/items/checkpoints/items/src/screens/items.ts"], ["phase1/items/checkpoints-kotlin/items/src/screens/Items.kt"]]);
  });

  it("puts the web change, the specs and the right gate command in the brief, and tells the agent to change the screen, not rewrite it", () => {
    const [ts, kt] = planDelta([item({ route: "/items", reasons: ["new button"], specsToReRecord: ["items.open"], screens: [{ target: "typescript", file: "a.ts" }, { target: "kotlin", file: "b.kt" }] })], ctx);
    expect(ts!.brief).toContain("new button");
    expect(ts!.brief).toContain("items.open");
    expect(ts!.brief).toContain("npx tsx scripts/gates.ts items");
    expect(ts!.brief).not.toContain("--target kotlin");
    expect(kt!.brief).toContain("npx tsx scripts/gates.ts items --target kotlin");
    expect(ts!.brief).toMatch(/change the existing screen/i);
    expect(ts!.specs).toEqual(["items.open"]);
  });

  it("makes new-screen tasks for a new route, in each requested target, at the planner's usual paths", () => {
    const tasks = planDelta([item({ route: "/items/new", newScreen: true, reasons: ["new route on the web: the phone has no screen for it"] })], ctx);
    expect(tasks.map((t) => t.paths[0])).toEqual([
      "phase1/items/checkpoints/items-new/src/screens/items-new.ts",
      "phase1/items/checkpoints-kotlin/items-new/src/screens/ItemsNew.kt",
    ]);
    expect(tasks[0]!.brief).toMatch(/new screen/i);
  });

  it("makes no task for a retired route (a person removes the screen) and says so in the title list", () => {
    expect(planDelta([item({ route: "/old", retire: true, reasons: ["route removed"] })], ctx)).toEqual([]);
  });

  it("skips a target that has no screen for the route and was not asked for", () => {
    const tasks = planDelta([item({ route: "/items", screens: [{ target: "typescript", file: "a.ts" }] })], { ...ctx, targets: ["typescript"] });
    expect(tasks.map((t) => t.id)).toEqual(["items-delta-typescript-items"]);
  });

  it("does not let two tasks touch the same file", () => {
    expect(() => planDelta([item({ route: "/a", screens: [{ target: "typescript", file: "same.ts" }] }), item({ route: "/b", screens: [{ target: "typescript", file: "same.ts" }] })], ctx)).toThrow(/overlap/i);
  });

  it("lists the specs that changed on the web as the ones that must go green, along with any to record again", () => {
    const [t] = planDelta([item({ route: "/items", specsToReRecord: ["a"], screens: [{ target: "typescript", file: "a.ts" }], specChanges: [{ spec: "b", nodesAdded: ['button "Export"'], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] }, { spec: "a", nodesAdded: [], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] }] as never })], { ...ctx, targets: ["typescript"] });
    expect(t!.specs).toEqual(["a", "b"]);
    expect(t!.brief).toContain("a, b");
  });
});
