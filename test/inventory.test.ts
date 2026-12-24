import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { routeFromFile, inventory } from "../src/lens/inventory";

const mini = path.resolve(__dirname, "fixtures/mini-next");
const real = path.resolve(__dirname, "../.work/web-ref");

describe("routeFromFile", () => {
  it.each([
    ["app/page.tsx", "/"],
    ["app/appraisals/page.tsx", "/appraisals"],
    ["app/appraisals/[id]/page.tsx", "/appraisals/[id]"],
    ["app/(marketing)/about/page.tsx", "/about"],
    ["app/docs/[...slug]/page.tsx", "/docs/[...slug]"],
    ["app/AppraiseYourSupervisor/page.tsx", "/AppraiseYourSupervisor"],
  ])("%s -> %s", (file, route) => {
    expect(routeFromFile(file)).toBe(route);
  });
  it("returns null for files that are not pages", () => {
    expect(routeFromFile("app/hooks/useItem.ts")).toBeNull();
    expect(routeFromFile("app/api/ping/route.ts")).toBeNull();
  });
});

describe("inventory (mini app)", () => {
  const inv = inventory(mini);
  const by = (r: string) => inv.find((s) => s.route === r)!;

  it("lists every page, sorted, and not route handlers", () => {
    expect(inv.map((s) => s.route)).toEqual(["/", "/about", "/docs/[...slug]", "/items/[id]"]);
  });
  it("derives params", () => {
    expect(by("/items/[id]").params).toEqual(["id"]);
    expect(by("/docs/[...slug]").params).toEqual(["slug"]);
    expect(by("/about").params).toEqual([]);
  });
  it("detects client components", () => {
    expect(by("/items/[id]").client).toBe(true);
    expect(by("/about").client).toBe(false);
  });
  it("follows hook -> server action and reports only the actions the page can reach", () => {
    expect(by("/items/[id]").actions.map((a) => a.name).sort()).toEqual(["getItem", "saveItem"]);
    expect(by("/about").actions).toEqual([]);
  });
  it("reports the tables and env vars each action touches", () => {
    const save = by("/items/[id]").actions.find((a) => a.name === "saveItem")!;
    expect(save.tables.sort()).toEqual(["item_audit", "items"]);
    expect(save.env).toEqual(["ITEMS_API_URL"]);
    const get = by("/items/[id]").actions.find((a) => a.name === "getItem")!;
    expect(get.tables).toEqual(["items"]);
    expect(get.env).toEqual([]);
  });
});

describe.skipIf(!existsSync(path.join(real, "app/appraisals/page.tsx")))("inventory (private app snapshot, Slice A)", () => {
  const slice = ["/appraisals", "/appraisals/[id]", "/AppraiseYourSupervisor"];
  const inv = inventory(real, { routes: slice });
  const by = (r: string) => inv.find((s) => s.route === r)!;

  it("finds the three Slice A screens", () => {
    expect(inv.map((s) => s.route).sort()).toEqual([...slice].sort());
  });
  it("/appraisals/[id] has an id param", () => {
    expect(by("/appraisals/[id]").params).toEqual(["id"]);
  });
  it("/appraisals reaches getEmployeeAppraisals and it reads the appraisals table", () => {
    const a = by("/appraisals").actions.find((x) => x.name === "getEmployeeAppraisals");
    expect(a).toBeDefined();
    expect(a!.tables).toContain("appraisals");
  });
  it("/AppraiseYourSupervisor reaches submitSupervisorFeedback", () => {
    expect(by("/AppraiseYourSupervisor").actions.map((a) => a.name)).toContain("submitSupervisorFeedback");
  });
});
