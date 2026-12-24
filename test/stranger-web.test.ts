// Phase 4, step 4.1: the stranger app (vercel/next-learn dashboard) runs from a copy against a private local Postgres,
// and its three screens open signed in. Skips when the copy is not installed.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { chromium, expect as pwExpect, type Browser } from "@playwright/test";
import { startPostgres, type PrivatePostgres } from "../src/stranger/postgres";
import { startWeb, type WebHandle } from "../src/web/run-web";
import { KNOWN_BLOCKED } from "../src/web/harness";
import { createServer } from "node:net";

// A page compiles the first time it is opened in dev, which takes a while.
const visible = pwExpect.configure({ timeout: 90_000 });
// The web process runs on a fixed clock. This app's session cookie expires 30 days after "now" by that clock, and the browser
// judges expiry by the real clock, so a fixed "now" in the past makes the browser drop the cookie and sign-in silently fails.
// The fixed time therefore has to be later than the real time of any run.
const FIXED_NOW = "2027-06-15T10:00:00.000Z";
const ROOT = ".work/stranger-ref";
const have = existsSync(`${ROOT}/node_modules/.bin/next`);
const data = have ? readFileSync(`${ROOT}/app/lib/placeholder-data.ts`, "utf8") : "";
const EMAIL = /email:\s*'([^']+)'/.exec(data)?.[1] ?? "";
const PASSWORD = /password:\s*'([^']+)'/.exec(data)?.[1] ?? "";

let pg: PrivatePostgres;
let web: WebHandle;
let browser: Browser;

const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); s.on("error", rej); });

beforeAll(async () => {
  if (!have) return;
  pg = await startPostgres({ dir: ".work/pg-stranger" });
  // The app's /seed route creates this extension from four queries running at once, which collide on a fresh database
  // (hosted Postgres ships with it already installed). So it is installed first, the way a hosted one would have it.
  pg.sql('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
  const port = await freePort();
  web = await startWeb({ webRoot: ROOT, fixedNow: FIXED_NOW, backendUrl: "http://127.0.0.1:1", port, env: { POSTGRES_URL: pg.url, AUTH_SECRET: "counterpart-local-run-secret", AUTH_URL: `http://localhost:${port}`, AUTH_TRUST_HOST: "true" } });
  const seeded = await fetch(`${web.url}/seed`);
  if (!seeded.ok) throw new Error(`seed failed: ${seeded.status} ${(await seeded.text()).slice(0, 300)}`);
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await web?.stop();
  await pg?.stop();
});

describe.skipIf(!have)("the stranger app on a private Postgres", { timeout: 180_000 }, () => {
  it("keeps the dashboard behind the sign-in page", async () => {
    const r = await fetch(`${web.url}/dashboard/invoices`, { redirect: "manual" });
    expect([302, 303, 307]).toContain(r.status);
    expect(r.headers.get("location") ?? "").toContain("/login");
  });

  it("signs in through the form and opens the invoices, create and edit pages with data", async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${web.url}/login`);
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: /log in/i }).click();
    await page.waitForURL(/\/dashboard/);

    await page.goto(`${web.url}/dashboard/invoices`);
    await visible(page.getByRole("heading", { name: "Invoices" })).toBeVisible();
    const rows = await page.locator("tbody tr").count();
    expect(rows).toBeGreaterThan(3);

    await page.goto(`${web.url}/dashboard/invoices/create`);
    await visible(page.getByRole("button", { name: /create invoice/i })).toBeVisible();

    await page.goto(`${web.url}/dashboard/invoices`);
    await page.locator("tbody a[href*='/edit']").first().click();
    await page.waitForURL(/\/edit/);
    await visible(page.getByRole("button", { name: /edit invoice/i })).toBeVisible();
    expect(web.blocked().filter((h) => !KNOWN_BLOCKED.has(h))).toEqual([]);
    await ctx.close();
  });
});
