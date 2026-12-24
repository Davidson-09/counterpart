// Phase 4, step 4.3: the generated routes for the stranger app, with the token sign-in the phone needs, running inside the
// app against its private database. Writes are read from the database, the same way the observer reads the web's.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { installRoutes } from "../src/gen/bff-install";
import { bootStranger, type Stranger } from "../src/stranger/target";

const have = existsSync(".work/stranger-ref/node_modules/.bin/next");
const CONTRACT = "phase4/invoices/contract.openapi.json";
let s: Stranger;
let token = "";
const DELBA = "3958dc9e-712f-4377-85e9-fec4b6a6442a";
const FIRST = "00000000-0000-4000-8000-000000000001";
const NONE = "00000000-0000-4000-8000-0000000000ff";

const call = async (path: string, init: RequestInit & { as?: string | null } = {}) => {
  const { as = token, ...rest } = init;
  const r = await fetch(`${s.web.url}/api/mobile/v1${path}`, { ...rest, headers: { "content-type": "application/json", ...(as ? { authorization: `Bearer ${as}` } : {}) }, redirect: "manual" });
  const text = await r.text();
  return { status: r.status, json: text ? JSON.parse(text) : null };
};
const send = (method: string, path: string, body?: unknown) => call(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const input = { customerId: DELBA, amount: 125.5, status: "paid" };

beforeAll(async () => {
  if (!have) return;
  installRoutes("invoices", CONTRACT, ".work/stranger-ref", { dir: "phase4/invoices", sessionFile: "phase4/invoices/_session.ts", refusalBodies: true });
  s = await bootStranger();
  const r = await call("/auth/token", { method: "POST", as: null, body: JSON.stringify({ email: "user@nextmail.com", password: "123456" }) });
  token = r.json?.token ?? "";
}, 300_000);
afterAll(async () => {
  await s?.close();
});

describe.skipIf(!have)("stranger routes", { timeout: 240_000 }, () => {
  it("signs a person in with email and password and gives a token", async () => {
    const r = await call("/auth/token", { method: "POST", as: null, body: JSON.stringify({ email: "user@nextmail.com", password: "123456" }) });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ token: expect.any(String), user: { id: "410544b2-4001-4271-9855-fec4b6a6442a", email: "user@nextmail.com", name: "User" } });
    expect(JSON.stringify(r.json)).not.toContain("123456");
  }, 60_000);

  it("refuses a wrong password, an unknown email and a body that is not credentials", async () => {
    for (const body of [{ email: "user@nextmail.com", password: "nope-nope" }, { email: "nobody@nextmail.com", password: "123456" }, { email: "not-an-email", password: "123456" }, {}]) {
      expect((await call("/auth/token", { method: "POST", as: null, body: JSON.stringify(body) })).status).toBe(401);
    }
  });

  it("answers nothing without a valid token", async () => {
    for (const p of ["/invoices", "/customers/options", `/invoices/${FIRST}`]) {
      expect((await call(p, { as: null })).status, p).toBe(401);
      expect((await call(p, { as: "junk" })).status, p).toBe(401);
    }
    expect((await call("/invoices", { method: "POST", as: null, body: JSON.stringify(input) })).status).toBe(401);
  });

  it("lists customers by name", async () => {
    const r = await call("/customers/options");
    expect(r.status).toBe(200);
    const names = r.json.map((c: any) => c.name);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b)));
    expect(r.json[0]).toEqual({ id: expect.any(String), name: expect.any(String) });
  });

  it("lists a page of six invoices, a search, and the page count", async () => {
    const first = await call("/invoices");
    expect(first.status).toBe(200);
    expect(first.json.items.length).toBe(6);
    expect(first.json.total_pages).toBeGreaterThan(1);
    expect(first.json.items[0]).toMatchObject({ id: expect.any(String), amount: expect.any(Number), status: expect.stringMatching(/^(pending|paid)$/), date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    const second = await call("/invoices?page=2");
    expect(second.json.items.map((i: any) => i.id)).not.toContain(first.json.items[0].id);
    const found = await call("/invoices?query=delba");
    expect(found.json.items.length).toBeGreaterThan(0);
    expect(found.json.items.every((i: any) => i.name.toLowerCase().includes("delba"))).toBe(true);
    expect((await call("/invoices?query=zzzzzz")).json).toEqual({ items: [], total_pages: 0 });
    expect((await call("/invoices?page=0")).status).toBe(422);
    expect((await call("/invoices?page=abc")).status).toBe(422);
  });

  it("creates an invoice as the database write the web makes, and refuses bad fields without writing", async () => {
    await s.target.reset();
    const ok = await send("POST", "/invoices", input);
    expect(ok.status).toBe(204);
    expect(await s.target.drainWrites()).toEqual([{ op: "invoices.insert", body: { customer_id: DELBA, amount: 12550, status: "paid", date: "2027-06-15" } }]);
    const bad = await send("POST", "/invoices", { customerId: DELBA, amount: 0, status: "paid" });
    expect(bad.status).toBe(422);
    expect(bad.json.errors.amount.length).toBeGreaterThan(0);
    expect((await send("POST", "/invoices", { customerId: DELBA, amount: 5, status: "late" })).status).toBe(422);
    expect(await s.target.drainWrites()).toEqual([]);
  });

  it("treats a customer or status left unchosen (empty) as the web does: missing, with the web's own messages", async () => {
    await s.target.reset();
    const r = await send("POST", "/invoices", { customerId: "", amount: "", status: "" });
    expect(r.status).toBe(422);
    expect(r.json).toEqual({ message: "Missing Fields. Failed to Create Invoice.", errors: { customerId: ["Please select a customer."], amount: ["Please enter an amount greater than $0."], status: ["Please select an invoice status."] } });
    const u = await send("PUT", `/invoices/${FIRST}`, { customerId: "", amount: 5, status: "" });
    expect(u.json.message).toBe("Missing Fields. Failed to Update Invoice.");
    expect(await s.target.drainWrites()).toEqual([]);
  });

  it("shows one invoice as the edit form does, in dollars", async () => {
    await s.target.reset();
    const r = await call(`/invoices/${FIRST}`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ id: FIRST, customer_id: expect.any(String), amount: expect.any(Number), status: expect.stringMatching(/^(pending|paid)$/) });
    expect(Math.abs(r.json.amount * 100 - Math.round(r.json.amount * 100))).toBeLessThan(1e-6);
    expect((await call(`/invoices/${NONE}`)).status).toBe(404);
    expect((await call("/invoices/not-an-id")).status).toBe(404);
  });

  it("updates an invoice, and refuses one that does not exist or fields that do not fit", async () => {
    await s.target.reset();
    expect((await send("PUT", `/invoices/${FIRST}`, input)).status).toBe(204);
    expect(await s.target.drainWrites()).toEqual([{ op: "invoices.update", body: { where: { id: `eq.${FIRST}` }, set: { customer_id: DELBA, amount: 12550, status: "paid" } } }]);
    expect((await send("PUT", `/invoices/${NONE}`, input)).status).toBe(404);
    expect((await send("PUT", `/invoices/${FIRST}`, { ...input, amount: -1 })).status).toBe(422);
    expect(await s.target.drainWrites()).toEqual([]);
  });

  it("deletes an invoice, and does nothing the second time", async () => {
    await s.target.reset();
    expect((await send("DELETE", `/invoices/${FIRST}`)).status).toBe(204);
    expect(await s.target.drainWrites()).toEqual([{ op: "invoices.delete", body: { where: { id: `eq.${FIRST}` }, set: null } }]);
    expect((await send("DELETE", `/invoices/${FIRST}`)).status).toBe(204);
    expect(await s.target.drainWrites()).toEqual([]);
  });
});
