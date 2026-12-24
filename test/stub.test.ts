import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { startStub, type Stub } from "../src/stub/supabase-stub";

const seed = () => ({
  users: { "tok-emp": { id: "u-emp", email: "emp@example.com" } },
  tables: {
    profiles: [
      { user_id: "u-emp", first_name: "Jane", role: "employee", status: "active", tenant_id: "t1" },
      { user_id: "u-sup", first_name: "Sam", role: "supervisor", status: "active", tenant_id: "t1" },
    ],
    tenants: [{ id: "t1", status: "active", edition: "legacy" }],
    appraisals: [
      { id: 1, user_id: "u-emp", title: "Q3", status: "completed", score: 4 },
      { id: 2, user_id: "u-emp", title: "Q4", status: "submitted", score: 5 },
      { id: 3, user_id: "u-sup", title: "Other", status: "draft", score: 3 },
    ],
  },
});

let stub: Stub;
beforeEach(async () => {
  stub = await startStub(seed());
});
afterEach(async () => {
  await stub.stop();
});

const get = (p: string, headers: Record<string, string> = {}) => fetch(stub.url + p, { headers });
const json = async (r: Response) => r.json() as Promise<any>;

describe("auth", () => {
  it("returns the user for a known bearer token", async () => {
    const r = await get("/auth/v1/user", { authorization: "Bearer tok-emp" });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ id: "u-emp", email: "emp@example.com", aud: "authenticated" });
  });
  it("401s an unknown or missing token", async () => {
    expect((await get("/auth/v1/user", { authorization: "Bearer nope" })).status).toBe(401);
    expect((await get("/auth/v1/user")).status).toBe(401);
  });
});

describe("reads", () => {
  it("filters with eq and projects columns", async () => {
    const rows = await json(await get("/rest/v1/appraisals?select=id,title&user_id=eq.u-emp"));
    expect(rows).toEqual([{ id: 1, title: "Q3" }, { id: 2, title: "Q4" }]);
  });
  it("supports in, order and limit", async () => {
    const rows = await json(await get("/rest/v1/appraisals?select=id&id=in.(1,2,3)&order=id.desc&limit=2"));
    expect(rows).toEqual([{ id: 3 }, { id: 2 }]);
  });
  it("supports neq, is.null and not.eq", async () => {
    expect((await json(await get("/rest/v1/appraisals?status=neq.draft"))).length).toBe(2);
    expect((await json(await get("/rest/v1/appraisals?score=is.null"))).length).toBe(0);
    expect((await json(await get("/rest/v1/appraisals?status=not.eq.completed"))).length).toBe(2);
  });
  it("returns one object for .single() and 406 when it is not exactly one row", async () => {
    const one = await get("/rest/v1/profiles?select=status,tenant_id&user_id=eq.u-emp", { accept: "application/vnd.pgrst.object+json" });
    expect(one.status).toBe(200);
    expect(await json(one)).toEqual({ status: "active", tenant_id: "t1" });
    const none = await get("/rest/v1/profiles?user_id=eq.ghost", { accept: "application/vnd.pgrst.object+json" });
    expect(none.status).toBe(406);
    expect((await json(none)).code).toBe("PGRST116");
  });
  it("reports an exact count in Content-Range", async () => {
    const r = await get("/rest/v1/appraisals?user_id=eq.u-emp", { prefer: "count=exact" });
    expect(r.headers.get("content-range")).toBe("0-1/2");
  });
});

describe("writes", () => {
  it("inserts, assigns an id, and returns the representation when asked", async () => {
    const r = await fetch(stub.url + "/rest/v1/appraisals", {
      method: "POST",
      headers: { "content-type": "application/json", prefer: "return=representation" },
      body: JSON.stringify({ user_id: "u-emp", title: "Q1", status: "draft" }),
    });
    expect(r.status).toBe(201);
    expect(await json(r)).toEqual([{ id: 4, user_id: "u-emp", title: "Q1", status: "draft" }]);
    expect(stub.state("appraisals").length).toBe(4);
  });
  it("updates only matching rows", async () => {
    const r = await fetch(stub.url + "/rest/v1/appraisals?id=eq.2", {
      method: "PATCH",
      headers: { "content-type": "application/json", prefer: "return=representation" },
      body: JSON.stringify({ status: "completed" }),
    });
    expect((await json(r))[0]).toMatchObject({ id: 2, status: "completed" });
    expect(stub.state("appraisals").find((x: any) => x.id === 1)!.status).toBe("completed");
    expect(stub.state("appraisals").find((x: any) => x.id === 3)!.status).toBe("draft");
  });
  it("deletes matching rows", async () => {
    await fetch(stub.url + "/rest/v1/appraisals?id=eq.3", { method: "DELETE" });
    expect(stub.state("appraisals").map((x: any) => x.id)).toEqual([1, 2]);
  });
  it("records every write as a logical effect", async () => {
    await fetch(stub.url + "/rest/v1/appraisals?id=eq.2", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "completed" }) });
    expect(stub.writes).toEqual([{ table: "appraisals", kind: "update", filter: { id: "eq.2" }, body: { status: "completed" } }]);
  });
  it("reset() restores the seed", async () => {
    await fetch(stub.url + "/rest/v1/appraisals?id=eq.3", { method: "DELETE" });
    stub.reset();
    expect(stub.state("appraisals").length).toBe(3);
    expect(stub.writes).toEqual([]);
  });
});

describe("failing loudly", () => {
  it("404s unknown tables and records them as unhandled", async () => {
    const r = await get("/rest/v1/mystery_table?select=*");
    expect(r.status).toBe(404);
    expect((await json(r)).code).toBe("PGRST205");
    expect(stub.unhandled).toEqual(["GET /rest/v1/mystery_table"]);
  });
  it("records unknown endpoints (functions, storage) as unhandled", async () => {
    expect((await get("/functions/v1/send-email")).status).toBe(404);
    expect(stub.unhandled).toContain("GET /functions/v1/send-email");
  });
});

describe("known noise", () => {
  it("records ignorable paths separately and does not count them as unhandled", async () => {
    const s2 = await startStub({ ...seed(), ignore: ["/realtime/"] });
    const r = await fetch(s2.url + "/realtime/v1/websocket");
    expect(r.status).toBe(404);
    expect(s2.unhandled).toEqual([]);
    expect(s2.ignored).toEqual(["GET /realtime/v1/websocket"]);
    await s2.stop();
  });
});

describe("browser access", () => {
  it("answers CORS preflight and tags responses", async () => {
    const pre = await fetch(stub.url + "/rest/v1/appraisals", { method: "OPTIONS", headers: { origin: "http://localhost:3100", "access-control-request-method": "GET" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("http://localhost:3100");
    const r = await get("/rest/v1/appraisals", { origin: "http://localhost:3100" });
    expect(r.headers.get("access-control-allow-origin")).toBe("http://localhost:3100");
  });
});

describe("rpc calls", () => {
  it("answers a listed rpc with its value and records a call to one that changes data as a write", async () => {
    const st = await startStub({ ...seed(), rpc: { leave_balance: [{ days_left: 12 }], decide_leave: null }, rpcWrites: ["decide_leave"] });
    try {
      const post = (n: string, b: unknown) => fetch(`${st.url}/rest/v1/rpc/${n}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      expect(await (await post("leave_balance", { p_user_id: "u-emp" })).json()).toEqual([{ days_left: 12 }]);
      expect(st.writes).toEqual([]);
      expect((await post("decide_leave", { p_application_id: 3, p_kind: "supervisor", p_decision: "approved" })).status).toBe(200);
      expect(st.writes).toEqual([{ table: "decide_leave", kind: "call", filter: {}, body: { p_application_id: 3, p_kind: "supervisor", p_decision: "approved" } }]);
      st.reset();
      expect(st.writes).toEqual([]);
    } finally {
      await st.stop();
    }
  });
});

describe("embedded relations in select", () => {
  const embedSeed = () => ({
    users: { "tok-emp": { id: "u-emp", email: "emp@example.com" } },
    tables: {
      profiles: [
        { user_id: "u-emp", first_name: "Jane", last_name: "Doe" },
        { user_id: "u-sup", first_name: "Sam", last_name: "Okafor" },
      ],
      expense_categories: [{ id: 1, name: "Meals", description: "Food" }],
      expense_requests: [
        { id: 7, employee_id: "u-emp", supervisor_id: "u-sup", category_id: 1, title: "Lunch" },
        { id: 8, employee_id: "u-emp", supervisor_id: null, category_id: 1, title: "Taxi" },
      ],
      expense_receipts: [{ id: 1, expense_request_id: 7, file_name: "r.pdf" }],
      expense_approvals: [{ id: 1, expense_request_id: 7, approver_id: "u-sup", action: "approved" }],
    },
  });
  let s2: Stub;
  beforeEach(async () => {
    s2 = await startStub(embedSeed());
  });
  afterEach(async () => {
    await s2.stop();
  });
  const q = async (select: string) => (await fetch(s2.url + `/rest/v1/expense_requests?select=${encodeURIComponent(select)}&order=id.asc`, { headers: { authorization: "Bearer tok-emp" } }).then((r) => r.json())) as any[];

  it("resolves a to-one embed by column name (category_id -> expense_categories)", async () => {
    const rows = await q("*,category:expense_categories(name,description)");
    expect(rows[0].category).toEqual({ name: "Meals", description: "Food" });
  });
  it("resolves a to-one embed through a named foreign key and gives null when the column is empty", async () => {
    const rows = await q("*,employee:profiles!expense_requests_employee_id_fkey(first_name),supervisor:profiles!expense_requests_supervisor_id_fkey(first_name)");
    expect(rows[0].employee).toEqual({ first_name: "Jane" });
    expect(rows[0].supervisor).toEqual({ first_name: "Sam" });
    expect(rows[1].supervisor).toBeNull();
  });
  it("resolves a to-many embed (receipts) as an array, empty when there are none, and a nested embed", async () => {
    const rows = await q("*,receipts:expense_receipts(*),approvals:expense_approvals(*,approver:profiles!expense_approvals_approver_id_fkey(first_name))");
    expect(rows[0].receipts).toEqual([{ id: 1, expense_request_id: 7, file_name: "r.pdf" }]);
    expect(rows[1].receipts).toEqual([]);
    expect(rows[0].approvals[0].approver).toEqual({ first_name: "Sam" });
    expect(rows[0].approvals[0].action).toBe("approved");
  });
});

describe("like and ilike patterns", () => {
  it("treat % as the wildcard, as the real database does, and * as well (the URL form)", async () => {
    const hit = async (q: string) => (await (await get(`/rest/v1/appraisals?select=id&or=${encodeURIComponent(q)}`, { authorization: "Bearer tok-emp" })).json()).map((r: any) => r.id);
    expect(await hit("title.ilike.%q3%,title.ilike.%zzz%")).toEqual([1]);
    expect(await hit("title.ilike.*Q4*")).toEqual([2]);
    expect(await hit("title.ilike.q%")).toEqual([1, 2]);
    expect(await hit("title.like.q%")).toEqual([]);
    expect(await hit("title.ilike.%nothing%")).toEqual([]);
  });
});

describe("column defaults on insert", () => {
  it("fills the defaults the seed names for a table, without overriding what the caller sent", async () => {
    const sd = { users: { "tok-emp": { id: "u-emp", email: "e@x" } }, tables: { items: [], profiles: [{ user_id: "u-emp", tenant_id: "t1", status: "active" }], tenants: [{ id: "t1", status: "active", edition: "legacy" }] }, defaults: { items: { status: "pending", flag: false } } };
    const st = await startStub(sd as any);
    try {
      const post = (b: unknown) => fetch(st.url + "/rest/v1/items", { method: "POST", headers: { authorization: "Bearer tok-emp", "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(b) }).then((r) => r.json());
      const a: any = await post({ title: "x" });
      expect(Array.isArray(a) ? a[0] : a).toMatchObject({ title: "x", status: "pending", flag: false });
      const b: any = await post({ title: "y", status: "paid" });
      expect(Array.isArray(b) ? b[0] : b).toMatchObject({ status: "paid", flag: false });
    } finally {
      await st.stop();
    }
  });
});
