import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { bootReference, KNOWN_BLOCKED, type Reference } from "../src/web/harness";

const have = existsSync(".work/web-ref/app/appraisals/page.tsx") && existsSync(".work/web-ref/node_modules/.bin/next");

describe.skipIf(!have)("reference web app running against the stub (Slice A, employee)", () => {
  let ref: Reference;
  beforeAll(async () => {
    ref = await bootReference();
  }, 240_000);
  afterAll(async () => {
    await ref?.close();
  }, 30_000);

  const listSnapshot = async () => {
    const s = await ref.openAs("tok-employee");
    try {
      await s.page.goto(ref.web.url + "/appraisals");
      await s.page.getByRole("row", { name: /2025 10 Dec 2025 Completed/ }).waitFor({ timeout: 60_000 });
      return await s.page.locator("main").ariaSnapshot();
    } finally {
      await s.close();
    }
  };

  it("renders the fixture appraisals on /appraisals", async () => {
    const snap = await listSnapshot();
    expect(snap).toContain('heading "My appraisals"');
    expect(snap).toContain("2026 10 Jun 2026 Draft");
    expect(snap).toContain("2026 1 Jun 2026 Submitted");
    expect(snap).toContain("2025 10 Dec 2025 Completed");
  }, 120_000);

  it("two loads in separate browser contexts produce identical output", async () => {
    expect(await listSnapshot()).toEqual(await listSnapshot());
  }, 180_000);

  it("the browser clock is pinned: a new appraisal defaults to the fixed date, not today", async () => {
    const s = await ref.openAs("tok-employee");
    try {
      await s.page.goto(ref.web.url + "/appraisals");
      await s.page.getByRole("button", { name: "New appraisal" }).click();
      await expect.poll(async () => s.page.getByText("2026-06-15", { exact: true }).count(), { timeout: 30_000 }).toBeGreaterThan(0);
    } finally {
      await s.close();
    }
  }, 120_000);

  it("never reached outside the machine, apart from known harmless attempts", () => {
    const unexpected = ref.web.blocked().filter((h) => !KNOWN_BLOCKED.has(h));
    expect(unexpected).toEqual([]);
  });

  it("the stub answered everything the app asked for", () => {
    expect(ref.stub.unhandled).toEqual([]);
  });
});
