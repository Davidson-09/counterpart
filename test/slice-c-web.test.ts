import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { bootReference, type Reference } from "../src/web/harness";

const have = existsSync(".work/web-ref/package.json");

describe.skipIf(!have)("Slice C pages open on the reference web app with the fixtures", { timeout: 150_000 }, () => {
  let ref: Reference;
  beforeAll(async () => {
    ref = await bootReference({ fixturePath: "phase1/slice-c/fixtures.json" });
  }, 240_000);
  afterAll(async () => {
    await ref?.close();
  }, 30_000);

  const text = async (as: string, path: string, wait: RegExp) => {
    const s = await ref.openAs(as);
    try {
      await s.page.goto(ref.web.url + path);
      await s.page.getByText(wait).first().waitFor({ timeout: 90_000 });
      return await s.page.locator("main").innerText();
    } finally {
      await s.close();
    }
  };

  it("/announcements lists a pinned and an ordinary announcement", async () => {
    const t = await text("tok-employee", "/announcements", /Office closed on Friday/);
    expect(t).toContain("Quarterly all-hands");
  });
  it("/logbook lists my trips and not a colleague's", async () => {
    const t = await text("tok-employee", "/logbook", /Lekki Phase 1/);
    expect(t).not.toContain("Secret destination");
  });
  it("/notifications lists my notifications", async () => {
    const t = await text("tok-employee", "/notifications", /Your leave request was approved/);
    expect(t).toContain("New announcement");
  });
  it("/expenses lists my requests", async () => {
    const t = await text("tok-employee", "/expenses", /Client lunch/);
    expect(t).toContain("Taxi to airport");
  });

  it("logging a trip saves it with the browser's location, and the address comes from a fixed lookup, not the internet", async () => {
    ref.stub.reset();
    const s = await ref.openAs("tok-employee");
    try {
      await s.page.goto(ref.web.url + "/logbook", { waitUntil: "domcontentloaded" });
      await s.page.getByRole("button", { name: "Log New Trip" }).click();
      await s.page.getByRole("textbox", { name: "Enter employee or passenger name" }).fill("Ade Bello");
      await s.page.getByRole("textbox", { name: "Enter destination" }).fill("Ikeja");
      await s.page.getByRole("button", { name: "Log Trip", exact: true }).click();
      await s.page.getByRole("cell", { name: "Ikeja", exact: true }).waitFor({ timeout: 60_000 });
      const insert = ref.stub.writes.find((w) => w.table === "trip_logs");
      expect(insert?.body).toMatchObject({ passenger: "Ade Bello", destination: "Ikeja", latitude: 6.4474, longitude: 3.3903 });
      expect(await s.page.locator("main").innerText()).toContain("Fixture Road, Ikeja, Lagos, Nigeria");
    } finally {
      await s.close();
    }
  });

  it("the browser's time zone is fixed (Africa/Lagos), so recorded times do not depend on the machine", async () => {
    const s = await ref.openAs("tok-employee");
    try {
      expect(await s.page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe("Africa/Lagos");
    } finally {
      await s.close();
    }
  });
});
