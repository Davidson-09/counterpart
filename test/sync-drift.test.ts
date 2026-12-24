import { describe, it, expect } from "vitest";
import { driftReport } from "../src/sync/drift";
import type { Change } from "../src/sync/snapshot";
import type { Spec } from "../src/spec";

const spec = (id: string, route: string, navs: string[] = []): Spec =>
  ({ version: 1, id, given: { fixture: "f", now: "n", as: "tok" }, when: [{ do: { kind: "open", route } }], then: { version: 1, id, steps: [{ action: `open ${route}`, navigation: route, requests: [], semantic: [] }, ...navs.map((n) => ({ action: "tap", navigation: n, requests: [], semantic: [] }))] }, dynamic: [] }) as Spec;

const specs = [spec("items.open", "/items"), spec("items.view", "/items", ["/items/1"]), spec("detail.open", "/items/1"), spec("home.open", "/")];
const screens = [
  { route: "/items", typescript: "checkpoints/items/src/screens/items.ts", kotlin: "checkpoints-kotlin/items/src/screens/Items.kt" },
  { route: "/items/[id]", typescript: "checkpoints/items-id/src/screens/items-id.ts" },
];

describe("drift report", () => {
  it("says nothing when nothing changed", () => {
    const r = driftReport([], { specs, screens });
    expect(r.items).toEqual([]);
    expect(r.text).toContain("Nothing changed");
  });

  it("a changed column on the web means the specs of that route are re-recorded and its screens (both targets) are reviewed, and the phone API may need to change", () => {
    const changes: Change[] = [{ kind: "action-changed", route: "/items", action: "app/actions.ts#listItems", params: null, tables: null, literalsAdded: ["given_name"], literalsRemoved: ["first_name"] }];
    const r = driftReport(changes, { specs, screens });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ route: "/items", specsToReRecord: ["items.open", "items.view"], contractMayChange: true });
    expect(r.items[0]!.screens).toEqual([
      { target: "typescript", file: "checkpoints/items/src/screens/items.ts" },
      { target: "kotlin", file: "checkpoints-kotlin/items/src/screens/Items.kt" },
    ]);
    expect(r.text).toContain("first_name");
    expect(r.text).toContain("given_name");
    expect(r.text).toContain("/items");
  });

  it("a new route owes a whole new screen on every target, with no specs yet", () => {
    const r = driftReport([{ kind: "route-added", route: "/reports" }], { specs, screens });
    expect(r.items).toEqual([{ route: "/reports", reasons: ["new route on the web: the phone has no screen for it"], specsToReRecord: [], screens: [], contractMayChange: true, newScreen: true }]);
  });

  it("a removed route can be retired", () => {
    const r = driftReport([{ kind: "route-removed", route: "/items/[id]" }], { specs, screens });
    expect(r.items[0]).toMatchObject({ route: "/items/[id]", retire: true });
    expect(r.text).toMatch(/removed/i);
  });

  it("a changed recorded spec names the new button and points at the screen that owns the spec's route", () => {
    const changes: Change[] = [{ kind: "spec-changed", spec: "detail.open", nodesAdded: ['button "Export"'], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] }];
    const r = driftReport(changes, { specs, screens });
    expect(r.items[0]).toMatchObject({ route: "/items/[id]", specsToReRecord: [] , screens: [{ target: "typescript", file: "checkpoints/items-id/src/screens/items-id.ts" }] });
    expect(r.items[0]!.specChanges).toEqual([{ spec: "detail.open", nodesAdded: ['button "Export"'], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] }]);
    expect(r.text).toContain('button "Export"');
  });

  it("a screen with no Kotlin version yet does not list Kotlin work", () => {
    const changes: Change[] = [{ kind: "action-changed", route: "/items/[id]", action: "a#b", params: { before: "x", after: "x, y" }, tables: null, literalsAdded: [], literalsRemoved: [] }];
    expect(driftReport(changes, { specs, screens }).items[0]!.screens.map((s) => s.target)).toEqual(["typescript"]);
  });

  it("lists each affected route once, even when several changes hit it", () => {
    const changes: Change[] = [
      { kind: "action-changed", route: "/items", action: "a#b", params: { before: "x", after: "y" }, tables: null, literalsAdded: [], literalsRemoved: [] },
      { kind: "spec-changed", spec: "items.open", nodesAdded: ['button "Export"'], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] },
    ];
    const r = driftReport(changes, { specs, screens });
    expect(r.items.map((i) => i.route)).toEqual(["/items"]);
    expect(r.items[0]!.reasons).toHaveLength(2);
  });

  it("says it once when many recorded journeys show the same change, and lists them", () => {
    const sc = (spec: string, extra: string[] = []): Change => ({ kind: "spec-changed", spec, nodesAdded: ['button "Export"', ...extra], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] });
    const r = driftReport([sc("items.open"), sc("items.view"), sc("detail.open", ['link "More"'])], { specs, screens });
    const items = r.items.find((i) => i.route === "/items")!;
    expect(items.reasons).toEqual(['2 recorded journeys (items.open, items.view) now show button "Export"']);
    expect(items.specChanges).toHaveLength(2);
    expect(r.items.find((i) => i.route === "/items/[id]")!.reasons).toEqual(['the recorded journey "detail.open" now shows button "Export", link "More"']);
  });

  it("says a journey recorded differently twice is unstable and needs a look, not a decision about the web", () => {
    const r = driftReport([{ kind: "journey-unstable", spec: "items.open" }], { specs, screens });
    expect(r.items[0]!.route).toBe("/items");
    expect(r.items[0]!.reasons).toEqual(['the journey "items.open" recorded differently twice with no change in between: it is unstable (a timer, a toast or an animation?) and was left out']);
  });
});
