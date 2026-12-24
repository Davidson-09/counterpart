// Day-0 on saas-starter, step D0.1: the app (a copy, never the original) runs against a private Postgres and its screens open signed in.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:net";
import { chromium, expect as pwExpect, type Browser } from "@playwright/test";
import { startPostgres, type PrivatePostgres } from "../src/stranger/postgres";
import { startWeb, type WebHandle } from "../src/web/run-web";
import { KNOWN_BLOCKED } from "../src/web/harness";

const ROOT = ".work/stranger2-ref";
const have = existsSync(`${ROOT}/node_modules/.bin/next`);
const visible = pwExpect.configure({ timeout: 120_000 });
// The session cookie lasts a day from the server's clock and the browser judges it by the real clock (same trap as the learning app).
const FIXED_NOW = "2027-06-15T10:00:00.000Z";
const seedSrc = have ? readFileSync(`${ROOT}/lib/db/seed.ts`, "utf8") : "";
const EMAIL = /const email = '([^']+)'/.exec(seedSrc)?.[1] ?? "";
const PASSWORD = /const password = '([^']+)'/.exec(seedSrc)?.[1] ?? "";

let pg: PrivatePostgres, web: WebHandle, browser: Browser;
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); s.on("error", rej); });

beforeAll(async () => {
  if (!have) return;
  const bcrypt = createRequire(path.resolve(ROOT) + "/")("bcryptjs");
  pg = await startPostgres({ dir: ".work/pg-saas", database: "saas" });
  // The app's own migration, then rows a seed would make (the app's seed needs a Stripe key, which the factory never uses).
  const mig = readFileSync(`${ROOT}/lib/db/migrations/0000_soft_the_anarchist.sql`, "utf8").split("--> statement-breakpoint");
  for (const s of mig) if (s.trim()) pg.sql(s);
  const hash = bcrypt.hashSync(PASSWORD, 10);
  pg.sql(`INSERT INTO users (id, name, email, password_hash, role) VALUES (1,'Ada Owner','${EMAIL}','${hash}','owner'),(2,'Ben Member','ben@example.com','${hash}','member'),(3,'Cy Other','cy@other.example','${hash}','owner')`);
  pg.sql(`INSERT INTO teams (id, name, plan_name, subscription_status) VALUES (1,'Test Team','Base','active'),(2,'Other Team',NULL,NULL)`);
  pg.sql(`INSERT INTO team_members (user_id, team_id, role) VALUES (1,1,'owner'),(2,1,'member'),(3,2,'owner')`);
  pg.sql(`INSERT INTO activity_logs (team_id, user_id, action, ip_address) VALUES (1,1,'SIGN_IN','10.0.0.1'),(1,2,'SIGN_UP','10.0.0.2'),(2,3,'SIGN_UP','10.0.0.3')`);
  const port = await freePort();
  web = await startWeb({ webRoot: ROOT, fixedNow: FIXED_NOW, backendUrl: "http://127.0.0.1:1", port, env: { POSTGRES_URL: pg.url, AUTH_SECRET: "counterpart-local-run-secret", BASE_URL: `http://localhost:${port}`, STRIPE_SECRET_KEY: "sk_test_local_placeholder", STRIPE_WEBHOOK_SECRET: "whsec_local_placeholder" } });
  browser = await chromium.launch();
}, 400_000);
afterAll(async () => { await browser?.close(); await web?.stop(); await pg?.stop(); });

describe.skipIf(!have)("saas-starter on a private Postgres", { timeout: 300_000 }, () => {
  it("keeps the dashboard behind sign-in", async () => {
    const r = await fetch(`${web.url}/dashboard`, { redirect: "manual" });
    expect([302, 303, 307]).toContain(r.status);
    expect(r.headers.get("location") ?? "").toContain("/sign-in");
  });

  it("signs in through the form and opens the dashboard screens with data", async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${web.url}/sign-in`);
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 120_000 });
    await visible(page.getByText("Team Members")).toBeVisible();
    await visible(page.getByText("Ben Member")).toBeVisible();
    expect(await page.getByText("Cy Other").count()).toBe(0); // another team's member is not shown
    for (const [route, text] of [["/dashboard/general", /Account Information/], ["/dashboard/security", /Password/], ["/dashboard/activity", /Activity Log/]] as const) {
      await page.goto(`${web.url}${route}`);
      await visible(page.getByText(text).first()).toBeVisible();
    }
    expect(web.blocked().filter((h) => !KNOWN_BLOCKED.has(h))).toEqual([]);
    await ctx.close();
  });
});
