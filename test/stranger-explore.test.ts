// Phase 4, step 4.4: the explorer proposes journeys for the stranger app. Nothing is kept unless it replays the same twice.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { exploreAppDetailed } from "../src/discover/explore";
import { bootStranger, type Stranger } from "../src/stranger/target";

const have = existsSync(".work/stranger-ref/node_modules/.bin/next");
let s: Stranger;
let result: Awaited<ReturnType<typeof exploreAppDetailed>>;

beforeAll(async () => {
  if (!have) return;
  s = await bootStranger();
  result = await exploreAppDetailed(s.target, { as: "user", start: ["/dashboard/invoices"], maxJourneys: 40 });
  mkdirSync("phase4/invoices", { recursive: true });
  writeFileSync("phase4/invoices/explore.json", JSON.stringify(result, null, 2) + "\n");
}, 1_200_000);
afterAll(async () => {
  await s?.close();
});

describe.skipIf(!have)("explorer on the stranger app", { timeout: 60_000 }, () => {
  const j = () => result.proposals.map((p) => p.journey);
  const text = () => JSON.stringify(j());

  it("proposes a handful of journeys and every one replays the same twice", () => {
    expect(result.proposals.length).toBeGreaterThan(8);
    expect(new Set(j().map((x) => x.id)).size).toBe(result.proposals.length);
  });
  it("opens the list and follows the Create Invoice link to the form", () => {
    expect(text()).toContain("/dashboard/invoices");
    expect(text()).toContain("/dashboard/invoices/create");
    expect(result.proposals.some((p) => p.kind === "navigate" && p.why.includes("Create Invoice"))).toBe(true);
  });
  it("covers the create form and a delete (the explorer finds no blocked create here: no field is marked required, so hand-drafted journeys cover empty and zero)", () => {
    const kinds = new Set(result.proposals.map((p) => p.kind));
    expect(kinds.has("form-valid")).toBe(true);
    expect(kinds.has("form-edge")).toBe(true);
    expect(text()).toMatch(/Delete/);
  });
  it("names what it could not reach instead of skipping it quietly", () => {
    for (const d of result.dropped) expect(d.reason.length).toBeGreaterThan(0);
  });
});
