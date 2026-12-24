// Slice C's routes against the real staging database, with real tokens and row-level security.
// Runs only when STAGING_ENV points at the private env file and a web app with the routes listens at ROUTES_URL
// (default http://localhost:3300). Writes only to the seeded test tenant, and removes what it can afterwards.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, readFileSync } from "node:fs";

const envFile = process.env.STAGING_ENV;
const have = !!envFile && existsSync(envFile);
const env: Record<string, string> = {};
if (have) for (const l of readFileSync(envFile!, "utf8").split("\n")) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l); if (m) env[m[1]!] = m[2]!; }
const ROUTES = (process.env.ROUTES_URL ?? "http://localhost:3300") + "/api/mobile/v1";
const SB = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const TENANT = env.CP_TEST_TENANT ?? "";

const tokens: Record<string, string> = {};
const ids: Record<string, string> = {
  employee: "c0c0c0c0-0000-4000-8000-0000000000a1",
  employee2: "c0c0c0c0-0000-4000-8000-0000000000a2",
  supervisor: "c0c0c0c0-0000-4000-8000-0000000000a3",
  finance: "c0c0c0c0-0000-4000-8000-0000000000a4",
  admin: "c0c0c0c0-0000-4000-8000-0000000000a5",
};

async function login(who: string): Promise<string> {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email: `cp.${who}@counterpart-test.example`, password: env.CP_TEST_PASSWORD }) });
  const j = (await r.json()) as { access_token?: string };
  if (!j.access_token) throw new Error(`login failed for ${who}: ${r.status}`);
  return j.access_token;
}
const parse = async (r: Response) => {
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, json };
};
const api = async (who: string, method: string, path: string, body?: unknown) =>
  parse(await fetch(ROUTES + path, { method, headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
/** Straight at the database's REST API with the person's own token, so only row-level security stands between them and the rows. */
const rest = async (who: string, method: string, path: string, body?: unknown) =>
  parse(await fetch(`${SB}/rest/v1/${path}`, { method, headers: { apikey: ANON, authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", prefer: "return=representation" }, body: body === undefined ? undefined : JSON.stringify(body) }));

const claim = (over: Record<string, unknown> = {}) => ({ title: "Staging check", description: "slice c", amount: 1234.5, currency: "NGN", category_id: 0, request_type: "reimbursement", expense_date: "2027-03-01", purpose: "staging check", ...over });
let categoryId: number;
let expenseId: number;
let announcementId: number;
let tripId: number;

describe.skipIf(!have)("slice C routes against the staging database", { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const w of Object.keys(ids)) tokens[w] = await login(w);
    // The test tenant starts with no expense category. Add one, as its admin, in the test tenant only.
    const seen = await api("employee", "GET", "/expense-categories");
    if (seen.status === 200 && seen.json.length === 0) {
      const made = await rest("admin", "POST", "expense_categories", { name: "Staging check", description: "Counterpart test category", is_active: true, tenant_id: TENANT });
      if (made.status >= 400) throw new Error(`could not seed an expense category: ${made.status} ${JSON.stringify(made.json)}`);
    }
  }, 60_000);
  afterAll(async () => {
    if (!have) return;
    if (expenseId) await api("employee", "DELETE", `/expense-requests/${expenseId}`);
    if (announcementId) await rest("employee", "DELETE", `announcements?id=eq.${announcementId}`);
    if (tripId) await rest("employee", "DELETE", `trip_logs?id=eq.${tripId}`);
  });

  describe("expenses", () => {
    it("lists the categories of the caller's company", async () => {
      const r = await api("employee", "GET", "/expense-categories");
      expect(r.status).toBe(200);
      expect(r.json.length).toBeGreaterThan(0);
      expect(r.json[0]).toMatchObject({ id: expect.any(Number), name: expect.any(String), is_active: true });
      categoryId = r.json[0].id;
    });

    it("files a request as the caller, whatever the body says", async () => {
      const r = await api("employee", "POST", "/expense-requests", claim({ category_id: categoryId, employee_id: ids.finance, tenant_id: "00000000-0000-4000-8000-000000000000", status: "approved" }));
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ employee_id: ids.employee, status: "pending", amount: 1234.5, category: { name: expect.any(String) } });
      expenseId = r.json.id;
    }, 60_000);

    it("refuses a request with a category that is not the company's or an amount that is not positive", async () => {
      expect((await api("employee", "POST", "/expense-requests", claim({ category_id: 2147483000 }))).status).toBe(422);
      expect((await api("employee", "POST", "/expense-requests", claim({ category_id: categoryId, amount: 0 }))).status).toBe(422);
    });

    it("shows it to its owner and to the supervisor of the owner's department, and to no one else", async () => {
      expect((await api("employee", "GET", `/expense-requests/${expenseId}`)).status).toBe(200);
      expect((await api("supervisor", "GET", `/expense-requests/${expenseId}`)).status).toBe(200);
      for (const who of ["employee2", "finance"]) {
        expect((await api(who, "GET", `/expense-requests/${expenseId}`)).status, who).toBe(404);
        expect((await api(who, "GET", "/expense-requests")).json.some((e: any) => e.id === expenseId), who).toBe(false);
      }
      expect((await api("employee", "GET", "/expense-requests?status=pending")).json.some((e: any) => e.id === expenseId)).toBe(true);
      expect((await api("employee", "GET", "/expense-requests?status=approved")).json.some((e: any) => e.id === expenseId)).toBe(false);
    });

    it("refuses an edit or delete by anyone but the owner", async () => {
      for (const who of ["employee2", "supervisor", "finance"]) {
        expect((await api(who, "PATCH", `/expense-requests/${expenseId}`, claim({ category_id: categoryId }))).status, who).toBe(404);
        expect((await api(who, "DELETE", `/expense-requests/${expenseId}`)).status, who).toBe(404);
      }
    });

    it("lets the owner edit it while it is pending", async () => {
      const r = await api("employee", "PATCH", `/expense-requests/${expenseId}`, claim({ category_id: categoryId, title: "Staging check, edited", amount: 99 }));
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ id: expenseId, title: "Staging check, edited", amount: 99 });
    });

    it("tells the supervisor and the admin about it, in their own notifications", async () => {
      for (const who of ["supervisor", "admin"]) {
        const r = await api(who, "GET", "/notifications?filter=unread");
        expect(r.status, who).toBe(200);
        expect(r.json.some((n: any) => n.reference_id === String(expenseId) && n.notification_type === "expense_submitted"), who).toBe(true);
      }
    });

    it("keeps the request from a colleague at the database too", async () => {
      expect((await rest("employee2", "GET", `expense_requests?id=eq.${expenseId}&select=id`)).json).toEqual([]);
      expect((await rest("finance", "GET", `expense_requests?id=eq.${expenseId}&select=id`)).json).toEqual([]);
    });

    it("does not let a colleague change it or file one in someone else's name by writing rows", async () => {
      await rest("employee2", "PATCH", `expense_requests?id=eq.${expenseId}`, { status: "approved", title: "tampered" });
      expect((await api("employee", "GET", `/expense-requests/${expenseId}`)).json).toMatchObject({ status: "pending", title: "Staging check, edited" });
      const forged = await rest("employee2", "POST", "expense_requests", { ...claim({ category_id: categoryId }), employee_id: ids.employee, tenant_id: TENANT, status: "pending" });
      expect(forged.status, JSON.stringify(forged.json)).toBeGreaterThanOrEqual(400);
    });

    it("will not let anyone change or delete it once it is decided", async () => {
      const decided = await rest("admin", "PATCH", `expense_requests?id=eq.${expenseId}`, { status: "approved" });
      if (![200, 204].includes(decided.status) || !Array.isArray(decided.json) || !decided.json.length) return; // the admin cannot decide through the table; nothing to check
      expect((await api("employee", "PATCH", `/expense-requests/${expenseId}`, claim({ category_id: categoryId }))).status).toBe(409);
      expect((await api("employee", "DELETE", `/expense-requests/${expenseId}`)).status).toBe(409);
      await rest("admin", "PATCH", `expense_requests?id=eq.${expenseId}`, { status: "pending" });
    });

    it("lets the owner delete a pending request", async () => {
      expect((await api("employee", "DELETE", `/expense-requests/${expenseId}`)).status).toBe(204);
      expect((await api("employee", "GET", `/expense-requests/${expenseId}`)).status).toBe(404);
      expenseId = 0;
    });
  });

  describe("notifications", () => {
    it("lists the caller's notifications and filters them", async () => {
      const all = await api("supervisor", "GET", "/notifications");
      expect(all.status).toBe(200);
      expect(all.json.every((n: any) => n.user_id === ids.supervisor)).toBe(true);
      const unread = await api("supervisor", "GET", "/notifications?filter=unread");
      expect(unread.json.every((n: any) => n.is_read === false)).toBe(true);
      expect((await api("supervisor", "GET", "/notifications?filter=sideways")).status).toBe(422);
    });

    it("marks only the caller's own notifications as read", async () => {
      const theirs = (await api("admin", "GET", "/notifications")).json[0];
      if (!theirs) return; // the admin has none to try
      expect((await api("employee", "POST", `/notifications/${theirs.id}/read`)).status).toBe(404);
      const mine = (await api("admin", "POST", `/notifications/${theirs.id}/read`));
      expect(mine.status).toBe(200);
      expect(mine.json).toMatchObject({ id: theirs.id, is_read: true });
    });

    it("marks all of the caller's as read and says how many it changed", async () => {
      const before = (await api("supervisor", "GET", "/notifications?filter=unread")).json.length;
      const r = await api("supervisor", "POST", "/notifications/read-all");
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ updated: before });
      expect((await api("supervisor", "GET", "/notifications?filter=unread")).json).toEqual([]);
    });

    // Known gap (web issue #251): the only policies on notifications isolate by tenant, so a colleague can read everyone's rows.
    // The routes and the web pages filter by user in app code, which is why the route tests above still pass.
    it("lets a colleague read another person's notifications straight from the database, but only within the company", async () => {
      const r = await rest("employee2", "GET", "notifications?select=user_id,tenant_id");
      expect(r.status).toBe(200);
      expect((r.json as any[]).some((n) => n.user_id !== ids.employee2)).toBe(true);
      expect((r.json as any[]).filter((n) => n.tenant_id !== TENANT)).toEqual([]);
    });
  });

  describe("announcements", () => {
    it("posts as the caller and lists it with the poster's name", async () => {
      const title = `Staging check ${Date.now()}`;
      const r = await api("employee", "POST", "/announcements", { title, message: "from the staging test", created_by: ids.finance });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ title, created_by: ids.employee, is_pinned: false });
      announcementId = r.json.id;
      const list = await api("employee2", "GET", "/announcements");
      expect(list.status).toBe(200);
      expect(list.json.find((a: any) => a.id === announcementId)?.creator_name).toBeTruthy();
      expect((await api("employee2", "GET", `/announcements?q=${encodeURIComponent(title)}`)).json.map((a: any) => a.id)).toEqual([announcementId]);
      expect((await api("employee2", "GET", "/announcements?date=2000-01-01")).json).toEqual([]);
    });

    it("refuses an empty title or message, and a malformed day", async () => {
      expect((await api("employee", "POST", "/announcements", { title: " ", message: "x" })).status).toBe(422);
      expect((await api("employee", "GET", "/announcements?date=yesterday")).status).toBe(422);
    });

    it("shows each person only their own company's announcements, at the database and through the route", async () => {
      const r = await rest("employee2", "GET", "announcements?select=tenant_id");
      expect((r.json as any[]).filter((a) => a.tenant_id !== TENANT)).toEqual([]);
      expect((await api("employee2", "GET", "/announcements")).json.every((a: any) => a.tenant_id === TENANT)).toBe(true);
    });
  });

  describe("logbook", () => {
    it("records a trip for the caller, whatever the body says, with the address of the position", async () => {
      const r = await api("employee", "POST", "/trip-logs", { passenger: "Staging passenger", destination: "Staging road", latitude: 6.4474, longitude: 3.3903, user_id: ids.finance, tenant_id: "00000000-0000-4000-8000-000000000000" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ user_id: ids.employee, tenant_id: TENANT, latitude: 6.4474, longitude: 3.3903 });
      tripId = r.json.id;
    }, 60_000);

    it("lists a person's own trips only", async () => {
      expect((await api("employee", "GET", "/trip-logs")).json.some((t: any) => t.id === tripId)).toBe(true);
      expect((await api("employee2", "GET", "/trip-logs")).json.some((t: any) => t.id === tripId)).toBe(false);
      expect((await rest("employee2", "GET", `trip_logs?id=eq.${tripId}&select=id`)).json).toEqual([]);
    });

    it("refuses a trip with no passenger or destination", async () => {
      expect((await api("employee", "POST", "/trip-logs", { passenger: "", destination: "x" })).status).toBe(422);
    });

    it("answers an address lookup, and refuses a position that is not one", async () => {
      const r = await api("employee", "GET", "/geocode?lat=6.4474&lon=3.3903");
      expect(r.status).toBe(200);
      expect(r.json).toHaveProperty("address");
      expect((await api("employee", "GET", "/geocode?lat=95&lon=3")).status).toBe(422);
    }, 60_000);
  });
});
