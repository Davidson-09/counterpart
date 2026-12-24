import { chromium, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { startStub, type Stub } from "../stub/supabase-stub";
import { startWeb, type WebHandle } from "./run-web";
import { sessionCookie } from "./session";

export const FIXED_NOW = "2026-06-15T10:00:00.000Z";

/** Hosts the reference app is known to try and fail to reach; harmless (image CDN, Next's own tooling). */
/** Where the browser thinks it is, and what the address lookup answers, so pages that use location record the same thing every time. */
export const FIXED_LOCATION = { latitude: 6.4474, longitude: 3.3903 };
export const FIXED_TIME_ZONE = "Africa/Lagos";
export const FIXED_ADDRESS = "Fixture Road, Ikeja, Lagos, Nigeria";

export const KNOWN_BLOCKED = new Set(["registry.npmjs.org", "cdn-icons-png.flaticon.com"]);

export type Reference = {
  stub: Stub;
  web: WebHandle;
  fixtures: any;
  /** A page signed in as the fixture user for `token`, with the browser clock pinned to FIXED_NOW. */
  openAs(token: string): Promise<{ page: Page; close(): Promise<void> }>;
  close(): Promise<void>;
};

async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
    s.on("error", rej);
  });
}

/** Boot stub + reference web app + browser. One of these per test file. */
export async function bootReference(opts: { fixturePath?: string; webRoot?: string; env?: Record<string, string> } = {}): Promise<Reference> {
  const fixtures = JSON.parse(readFileSync(opts.fixturePath ?? "phase0/fixtures/slice-a.json", "utf8"));
  const stub = await startStub(fixtures);
  const web = await startWeb({ webRoot: opts.webRoot ?? ".work/web-ref", backendUrl: stub.url, port: await freePort(), fixedNow: FIXED_NOW, env: opts.env });
  const browser: Browser = await chromium.launch();
  return {
    stub,
    web,
    fixtures,
    async openAs(token) {
      const user = fixtures.users[token];
      if (!user) throw new Error(`no fixture user for token ${token}`);
      const ctx = await browser.newContext({ geolocation: FIXED_LOCATION, permissions: ["geolocation"], timezoneId: FIXED_TIME_ZONE });
      await ctx.route("https://nominatim.openstreetmap.org/**", (r) =>
        r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ display_name: FIXED_ADDRESS }) }),
      );
      const c = sessionCookie(stub.url, user, token);
      await ctx.addCookies([{ name: c.name, value: c.value, url: web.url }]);
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date(FIXED_NOW));
      return { page, close: () => ctx.close() };
    },
    async close() {
      await browser.close();
      await web.stop();
      await stub.stop();
    },
  };
}
