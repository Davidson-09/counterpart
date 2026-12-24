import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { screensOf, chooseSpecs } from "../src/target/app-gates";

const root = mkdtempSync(path.join(os.tmpdir(), "cp-scope-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
type S = Parameters<typeof screensOf>[0];
/** A spec that opens a route and then may tap through to others: navigation per step, "stay" when it does not move. */
const spec = (id: string, opens: string, ...goesTo: string[]): S => ({ id, when: [{ do: { kind: "open", route: opens } }, ...goesTo.map(() => ({ do: { kind: "tap" } }))], then: { steps: [{ navigation: "stay" }, ...goesTo.map((g) => ({ navigation: g }))] } }) as unknown as S;

describe("which screens a spec is about", () => {
  it("is the screen of the route it opens plus every route it ends up on", () => {
    expect(screensOf(spec("dashboard-activity.open.1", "/dashboard/activity"))).toEqual(["dashboard-activity"]);
    expect(screensOf(spec("dashboard.navigate.1", "/dashboard", "/pricing"))).toEqual(["dashboard", "pricing"]);
  });
  it("names the front page the way the planner does, not by the spec's id", () => {
    expect(screensOf(spec("root.open.1", "/"))).toEqual(["home"]);
  });
});

describe("which specs a slice is judged on", () => {
  const all = [
    spec("dashboard.open.1", "/dashboard"), spec("dashboard.navigate.1", "/dashboard", "/pricing"),
    spec("dashboard-activity.open.1", "/dashboard/activity"), spec("pricing.open.1", "/pricing"),
  ];
  const own = ["dashboard", "dashboard-activity", "dashboard-general"];
  const ids = (xs: S[]) => xs.map((x) => (x as unknown as { id: string }).id);

  it("puts specs that open or end on another slice's screen aside for the combined check", () => {
    const r = chooseSpecs(all, { own });
    expect(ids(r.judged)).toEqual(["dashboard.open.1", "dashboard-activity.open.1"]);
    expect(ids(r.later)).toEqual(["dashboard.navigate.1", "pricing.open.1"]);
  });
  it("while screens are still being written, also waits for the specs whose screens have no folder yet", () => {
    const cp = path.join(root, "checkpoints");
    mkdirSync(path.join(cp, "dashboard"), { recursive: true });
    const r = chooseSpecs(all, { own, built: cp });
    expect(ids(r.judged)).toEqual(["dashboard.open.1"]);
    expect(ids(r.later)).toEqual(["dashboard.navigate.1", "pricing.open.1"]);
  });
  it("without a list of the slice's own screens, judges every spec whose screens exist", () => {
    const cp = path.join(root, "cp2");
    mkdirSync(path.join(cp, "dashboard"), { recursive: true }); mkdirSync(path.join(cp, "pricing"), { recursive: true });
    const r = chooseSpecs(all, { built: cp });
    expect(ids(r.judged)).toEqual(["dashboard.open.1", "dashboard.navigate.1", "pricing.open.1"]);
    expect(r.later).toEqual([]);
  });
  it("judges everything when asked nothing", () => {
    expect(chooseSpecs(all, {}).judged).toHaveLength(4);
  });
});
