import { describe, it, expect } from "vitest";
import { checkManifest } from "../src/derivation/check-manifest";
import { fillEnv } from "../src/target/manifest";

const m = { name: "shop", root: "/nope", fixedNow: "2027-06-15T10:00:00.000Z", env: {}, database: { name: "s", migrations: [], seed: [], tables: [{ name: "t", key: "id" }] }, login: { path: "/sign-in", emailLabel: "Email", passwordLabel: "Password", button: "sign in", landsOn: "/dashboard" }, people: [{ slug: "ada", email: "a@x.io", password: "pw" }, { slug: "bob", email: "b@x.io", password: "pw" }] } as never;
const page = (text: string) => ({ page: { locator: () => ({ innerText: async () => text }), url: () => "http://x/dashboard" }, close: async () => {} });
const handle = (openAs: (as: string) => Promise<unknown>, log: string[] = []) => async () => ({ target: { openAs } as never, close: async () => { log.push("closed"); } });
const installed = { needsInstall: false };

describe("checking a manifest by really using it", () => {
  it("passes when the app starts and every person signs in and sees content; the app is always closed", async () => {
    const log: string[] = [];
    const r = await checkManifest(m, { ...installed, boot: handle(async () => page("Welcome back, this is the dashboard with plenty of real content"), log) });
    expect(r).toEqual({ ok: true, problems: [], fixable: true }); expect(log).toEqual(["closed"]);
  });
  it("says which person could not sign in and why, and checks the others too", async () => {
    const r = await checkManifest(m, { ...installed, boot: handle(async (as) => { if (as === "ada") throw new Error("locator.fill: Timeout 30000ms exceeded.\nwaiting for getByLabel('Email')"); return page("dashboard content that is long enough to count"); }) });
    expect(r.ok).toBe(false); expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/signing in as ada/i); expect(r.problems[0]).toMatch(/Timeout 30000ms/); expect(r.problems[0]).not.toMatch(/waiting for/);
  });
  it("a page that is empty or shows an error after signing in is a problem", async () => {
    const empty = await checkManifest(m, { ...installed, boot: handle(async () => page("")) });
    expect(empty.problems[0]).toMatch(/nothing on the page/i);
    const err = await checkManifest(m, { ...installed, boot: handle(async () => page("Application error: a server-side exception has occurred")) });
    expect(err.problems[0]).toMatch(/error/i);
  });
  it("an app that does not start is one problem, with the first line of the reason", async () => {
    const r = await checkManifest(m, { ...installed, boot: async () => { throw new Error("relation \"users\" does not exist\n at x"); } });
    expect(r.problems).toEqual([expect.stringMatching(/starting the app failed: relation "users" does not exist/i)]); expect(r.fixable).toBe(true);
  });
  it("missing packages cannot be fixed by the agent", async () => {
    const r = await checkManifest(m, { needsInstall: true, boot: handle(async () => page("x")) });
    expect(r).toMatchObject({ ok: false, fixable: false }); expect(r.problems[0]).toMatch(/not installed/);
  });
});

describe("manifest settings that point at the private database", () => {
  it("fills {{pgUrl}} and {{baseUrl}} in env values and leaves everything else alone", () => {
    expect(fillEnv({ DATABASE_URL: "{{pgUrl}}", NEXTAUTH_URL: "{{baseUrl}}/", A: "plain", B: "x{{pgUrl}}y{{pgUrl}}" }, { pgUrl: "postgres://h/db", baseUrl: "http://localhost:3000" }))
      .toEqual({ DATABASE_URL: "postgres://h/db", NEXTAUTH_URL: "http://localhost:3000/", A: "plain", B: "xpostgres://h/dbypostgres://h/db" });
  });
});

describe("checking the pages and the outside services they call", () => {
  const pages = (status: Record<string, number>, text: Record<string, string> = {}) => {
    const visited: string[] = [];
    let at = "/dashboard";
    const sess = { page: { goto: async (u: string) => { at = u.replace("http://app", ""); visited.push(at); return { status: () => status[at] ?? 200 }; }, locator: () => ({ innerText: async () => text[at] ?? "Plenty of real content on this page, nothing wrong" }), url: () => "http://app" + at }, close: async () => {} };
    return { visited, boot: (extra: Record<string, unknown> = {}) => async () => ({ target: { openAs: async () => sess, url: "http://app" } as never, close: async () => {}, ...extra }) };
  };
  it("opens every given page as the first person, and reports one that fails with its route", async () => {
    const p = pages({ "/pricing": 500 });
    const r = await checkManifest(m, { ...installed, routes: ["/pricing", "/settings"], boot: p.boot() });
    expect(p.visited).toEqual(["/pricing", "/settings"]);
    expect(r.ok).toBe(false); expect(r.problems).toEqual([expect.stringMatching(/\/pricing.*error/i)]);
  });
  it("tells the agent exactly which outside call has no stand-in, with its method and path, and which entry lacks an answer", async () => {
    const p = pages({});
    const services = { discovered: () => [{ service: "(none)", host: "api.resend.com", method: "POST", path: "/emails" }, { service: "(none)", host: "api.resend.com", method: "POST", path: "/emails" }], unmatched: () => [{ service: "stripe", host: "api.stripe.com", method: "GET", path: "/v1/products" }] };
    const r = await checkManifest(m, { ...installed, routes: ["/pricing"], boot: p.boot({ services, web: { blocked: () => [] } }) });
    expect(r.ok).toBe(false);
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0]).toMatch(/POST https:\/\/api\.resend\.com\/emails.*no .?services.? entry for api\.resend\.com/i);
    expect(r.problems[1]).toMatch(/stripe.*no answer.*GET \/v1\/products/i);
  });
  it("a connection the stand-ins cannot cover (not a web request) is reported with its host", async () => {
    const p = pages({});
    const r = await checkManifest(m, { ...installed, routes: ["/x"], boot: p.boot({ web: { blocked: () => ["smtp.mailer.com"] } }) });
    expect(r.problems[0]).toMatch(/smtp\.mailer\.com/);
  });
  it("without pages to open it checks only the first page, as before", async () => {
    const p = pages({});
    const r = await checkManifest(m, { ...installed, boot: p.boot() });
    expect(r.ok).toBe(true); expect(p.visited).toEqual([]);
  });
});
