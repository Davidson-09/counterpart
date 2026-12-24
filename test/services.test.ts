import { describe, it, expect, afterEach } from "vitest";
import { startServices, servicesSchema, type Services } from "../src/target/services";

let live: Services | null = null;
afterEach(async () => { await live?.stop(); live = null; });
const call = (s: Services, host: string, method: string, path: string, body?: string, type = "application/json") =>
  fetch(`http://127.0.0.1:${s.port}${path}`, { method, headers: { "x-cp-host": host, "content-type": type }, ...(body ? { body } : {}) });

const stripe = servicesSchema.parse([{
  name: "stripe", hosts: ["api.stripe.com"],
  responses: [
    { match: "GET /v1/prices", body: { object: "list", data: [{ id: "price_1", unit_amount: 800 }] } },
    { match: "GET /v1/products/:id", body: { id: "prod_1", name: "Base" } },
    { match: "POST /v1/customers", create: "customers" },
    { match: "GET /v1/customers/:id", from: "customers" },
    { match: "GET /v1/customers", list: "customers" },
    { match: "POST /v1/billing_portal/sessions", status: 200, body: { url: "http://localhost/portal" } },
    { match: "DELETE /v1/subscriptions/*", log: true },
  ],
}]);

describe("stand-in services", () => {
  it("answers a fixed call from the manifest and logs it under the service's name", async () => {
    live = await startServices(stripe);
    const r = await call(live, "api.stripe.com", "GET", "/v1/prices?active=true");
    expect(r.status).toBe(200);
    expect((await r.json()).data[0].unit_amount).toBe(800);
    expect(live.calls()).toEqual([expect.objectContaining({ service: "stripe", method: "GET", path: "/v1/prices" })]);
  });
  it("matches path parameters and wildcards, and a log-only entry answers an empty success", async () => {
    live = await startServices(stripe);
    expect((await (await call(live, "api.stripe.com", "GET", "/v1/products/prod_9")).json()).name).toBe("Base");
    const r = await call(live, "api.stripe.com", "DELETE", "/v1/subscriptions/sub_1");
    expect(r.status).toBe(200); expect(await r.json()).toEqual({});
  });
  it("remembers what was made: create, read one, list (form bodies work, as Stripe's do)", async () => {
    live = await startServices(stripe);
    const made = await (await call(live, "api.stripe.com", "POST", "/v1/customers", "email=a%40b.c&name=Ada", "application/x-www-form-urlencoded")).json();
    expect(made).toMatchObject({ email: "a@b.c", name: "Ada" }); expect(made.id).toMatch(/^customers_/);
    expect((await (await call(live, "api.stripe.com", "GET", `/v1/customers/${made.id}`)).json()).name).toBe("Ada");
    const list = await (await call(live, "api.stripe.com", "GET", "/v1/customers")).json();
    expect(list).toMatchObject({ object: "list", has_more: false }); expect(list.data).toHaveLength(1);
    expect((await call(live, "api.stripe.com", "GET", "/v1/customers/nope")).status).toBe(404);
  });
  it("a call the manifest has no answer for gets a plain 404 and is listed as unmatched", async () => {
    live = await startServices(stripe);
    const r = await call(live, "api.stripe.com", "GET", "/v1/charges");
    expect(r.status).toBe(404);
    expect((await r.json()).error.message).toMatch(/stripe.*no answer.*GET \/v1\/charges/i);
    expect(live.unmatched()).toEqual([expect.objectContaining({ service: "stripe", method: "GET", path: "/v1/charges" })]);
  });
  it("in discovery a host nobody covers is recorded with its calls and gets an empty success", async () => {
    live = await startServices(stripe, { discover: true });
    const r = await call(live, "api.resend.com", "POST", "/emails", JSON.stringify({ to: "x" }));
    expect(r.status).toBe(200);
    expect(live.discovered()).toEqual([expect.objectContaining({ host: "api.resend.com", method: "POST", path: "/emails" })]);
    expect(live.map()["api.stripe.com"]).toBe(`127.0.0.1:${live.port}`);
  });
  it("without discovery an unknown host is refused", async () => {
    live = await startServices(stripe);
    expect((await call(live, "api.resend.com", "POST", "/emails")).status).toBe(502);
  });
  it("drainCalls hands back the service names used since the last drain; reset forgets what was remembered", async () => {
    live = await startServices(stripe);
    await call(live, "api.stripe.com", "GET", "/v1/prices");
    expect(live.drainCalls()).toEqual(["stripe"]); expect(live.drainCalls()).toEqual([]);
    await call(live, "api.stripe.com", "POST", "/v1/customers", JSON.stringify({ name: "x" }));
    live.reset();
    expect((await (await call(live, "api.stripe.com", "GET", "/v1/customers")).json()).data).toHaveLength(0);
  });
  it("fills {{baseUrl}} in answers with where the app is served, so a link the app sends the browser to leads back into the app", async () => {
    live = await startServices(servicesSchema.parse([{ name: "stripe", hosts: ["api.stripe.com"], responses: [{ match: "POST /v1/billing_portal/sessions", body: { url: "{{baseUrl}}/dashboard", nested: ["{{baseUrl}}/x"] } }] }]), { vars: { baseUrl: "http://localhost:3000" } });
    expect(await (await call(live, "api.stripe.com", "POST", "/v1/billing_portal/sessions")).json()).toEqual({ url: "http://localhost:3000/dashboard", nested: ["http://localhost:3000/x"] });
  });
  it("the manifest shape rejects an entry that does nothing, and a service with no hosts", () => {
    expect(() => servicesSchema.parse([{ name: "x", hosts: [] }])).toThrow();
    expect(() => servicesSchema.parse([{ name: "x", hosts: ["h"], responses: [{ match: "GET /a" }] }])).toThrow(/answer/i);
  });
});
