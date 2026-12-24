// Step 2.6: the generated routes against the real staging database, with real tokens.
// Runs only when STAGING_ENV points at a private env file (URL, anon key, test password) and a web app with the routes
// is listening at ROUTES_URL (default http://localhost:3300). It writes only to the seeded test tenant.
import { describe, it, expect, beforeAll } from "vitest";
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
const api = async (who: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(ROUTES + path, { method, headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, json };
};
/** Straight at the database's REST API with the person's own token, so only row-level security stands between them and the rows. */
const rest = async (who: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, headers: { apikey: ANON, authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", prefer: "return=representation" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, json };
};

const leave = (over: Record<string, unknown> = {}) => ({ leave_type: "Annual Leave", reason: "staging check", employee_reliever: "Kemi", start_date: "2027-03-01", end_date: "2027-03-02", ...over });
const results = { self_appraisal: [{ sn: "1", category: "Delivery", weight: "50", score: 4, feedback: "ok" }, { sn: "2", category: "Collaboration", weight: "50", score: 4, feedback: "ok" }], comments: "staging check" };

let leaveId: number;
let appraisalId: number;

describe.skipIf(!have)("routes against the staging database", { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const w of Object.keys(ids)) tokens[w] = await login(w);
  }, 60_000);

  describe("identity", () => {
    it("answers each person with their own profile and tenant", async () => {
      const r = await api("employee", "GET", "/me");
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ user_id: ids.employee, department: "Engineering", tenant: { id: TENANT } });
    });
    it("refuses a junk token", async () => {
      tokens.junk = "not-a-token";
      expect((await api("junk", "GET", "/me")).status).toBe(401);
    });
    // Known gap (web issue #242): the web app's middleware sends a request with no Authorization header to /login (307) before the route can answer 401.
    it("sends a request with no token to the login page rather than answering 401", async () => {
      const r = await fetch(ROUTES + "/me", { redirect: "manual" });
      expect(r.status).toBe(307);
      expect(r.headers.get("location") ?? "").toContain("/login");
    });
  });

  describe("leave", () => {
    it("creates an application the database prices and snapshots approval steps for", async () => {
      const r = await api("employee", "POST", "/leave-applications", leave());
      expect([200, 201]).toContain(r.status);
      expect(r.json).toMatchObject({ user_id: ids.employee, leave_type: "Annual Leave", days_requested: 2, over_limit: false });
      expect(r.json.steps.length).toBeGreaterThan(0);
      leaveId = r.json.id;
    }, 60_000);

    it("lists it to its owner and to no one else", async () => {
      expect((await api("employee", "GET", "/leave-applications")).json.some((a: any) => a.id === leaveId)).toBe(true);
      expect((await api("employee2", "GET", "/leave-applications")).json.some((a: any) => a.id === leaveId)).toBe(false);
    });

    it("refuses an edit or delete by someone else", async () => {
      expect((await api("employee2", "PATCH", `/leave-applications/${leaveId}`, leave())).status).toBe(404);
      expect((await api("employee2", "DELETE", `/leave-applications/${leaveId}`)).status).toBe(404);
    });

    it("shows a balance to the owner and the supervisor, not to a stranger or another department", async () => {
      expect((await api("employee", "GET", "/leave-balance?year=2027")).status).toBe(200);
      expect((await api("supervisor", "GET", `/leave-balance?year=2027&user_id=${ids.employee}`)).status).toBe(200);
      expect((await api("employee2", "GET", `/leave-balance?year=2027&user_id=${ids.employee}`)).status).toBe(404);
      expect((await api("finance", "GET", `/leave-balance?year=2027&user_id=${ids.employee}`)).status).toBe(404);
    });

    it("needs the over-limit tick for a request longer than the allowance", async () => {
      const long = leave({ start_date: "2027-04-05", end_date: "2027-07-30" });
      expect([400, 422]).toContain((await api("employee", "POST", "/leave-applications", long)).status);
      const ok = await api("employee", "POST", "/leave-applications", { ...long, over_limit_acknowledged: true });
      expect([200, 201]).toContain(ok.status);
      expect(ok.json.over_limit).toBe(true);
      expect((await api("employee", "DELETE", `/leave-applications/${ok.json.id}`)).status).toBe(204);
    }, 60_000);

    it("shows the supervisor their department's applications, and no one else", async () => {
      const r = await api("supervisor", "GET", "/supervisor/leave-applications");
      expect(r.status).toBe(200);
      expect(r.json.some((a: any) => a.id === leaveId)).toBe(true);
      expect((await api("finance", "GET", "/supervisor/leave-applications")).status).toBe(403);
      expect((await api("employee", "GET", "/supervisor/leave-applications")).status).toBe(403);
    });

    it("lets only the supervisor decide, through decide_leave", async () => {
      expect((await api("employee", "PUT", `/supervisor/leave-applications/${leaveId}/status`, { status: "approved" })).status).toBe(403);
      expect((await api("finance", "PUT", `/supervisor/leave-applications/${leaveId}/status`, { status: "approved" })).status).toBe(403);
      const r = await api("supervisor", "PUT", `/supervisor/leave-applications/${leaveId}/status`, { status: "approved" });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ id: leaveId, kind: "supervisor", decision: "approved" });
      const mine = (await api("employee", "GET", "/leave-applications")).json.find((a: any) => a.id === leaveId);
      expect(mine.supervisor_status).toBe("approved");
    }, 60_000);

    it("will not let the owner edit or delete once a decision is in", async () => {
      expect((await api("employee", "PATCH", `/leave-applications/${leaveId}`, leave())).status).toBe(409);
      expect((await api("employee", "DELETE", `/leave-applications/${leaveId}`)).status).toBe(409);
    });
  });

  describe("row-level security, straight at the database", () => {
    it("shows each person only their own tenant", async () => {
      for (const table of ["profiles", "leave_applications", "appraisals", "departments"]) {
        const r = await rest("employee", "GET", `${table}?select=tenant_id`);
        expect(r.status, table).toBe(200);
        expect((r.json as any[]).filter((x) => x.tenant_id !== TENANT), table).toEqual([]);
      }
    });
    // Known gap (web issue #241): leave_applications policies isolate by tenant only, so a colleague, even in another department, can read the whole row.
    // The routes and the web screens filter by user in app code, which is why the route tests above still pass. Writes are guarded by triggers.
    it("lets a colleague read another person's leave row straight from the database", async () => {
      expect((await rest("employee2", "GET", `leave_applications?id=eq.${leaveId}&select=id`)).json).toEqual([{ id: leaveId }]);
      expect((await rest("finance", "GET", `leave_applications?id=eq.${leaveId}&select=id`)).json).toEqual([{ id: leaveId }]);
    });
    it("does not let an employee approve their own leave by writing the row", async () => {
      const r = await rest("employee", "PATCH", `leave_applications?id=eq.${leaveId}`, { supervisor_status: "approved", hr_status: "approved", status: "approved" });
      const after = (await api("employee", "GET", "/leave-applications")).json.find((a: any) => a.id === leaveId);
      expect(after.hr_status ?? null, JSON.stringify(r)).not.toBe("approved");
    });
  });

  describe("appraisals", () => {
    it("saves a draft and submits it, for its owner", async () => {
      const d = await api("employee", "POST", "/appraisals", { appraisalPeriod: "Staging check 2026", results });
      expect([200, 201]).toContain(d.status);
      expect(d.json).toMatchObject({ employee_id: ids.employee, status: "draft" });
      appraisalId = d.json.id;
      const s = await api("employee", "POST", `/appraisals/${appraisalId}/submit`);
      expect(s.status).toBe(200);
      expect(s.json.status).toBe("submitted");
    }, 60_000);
    it("keeps it from a colleague through the routes", async () => {
      expect((await api("employee2", "GET", `/appraisals/${appraisalId}`)).status).toBe(404);
      expect((await api("employee2", "POST", `/appraisals/${appraisalId}/submit`)).status).toBe(404);
      expect((await api("employee2", "GET", "/appraisals")).json.some((a: any) => a.id === appraisalId)).toBe(false);
    });
    // Web issue #236: the app code has no ownership check on save, so the database has to be the one that refuses.
    it("keeps it from a colleague at the database too (issue #236)", async () => {
      const r = await rest("employee2", "PATCH", `appraisals?id=eq.${appraisalId}`, { appraisal_period: "tampered" });
      const mine = await api("employee", "GET", `/appraisals/${appraisalId}`);
      expect(mine.json.appraisal_period, JSON.stringify(r)).toBe("Staging check 2026");
    });
    it("does not let a colleague create an appraisal in someone else's name", async () => {
      const r = await rest("employee2", "POST", "appraisals", { appraisal_period: "forged", employee_id: ids.employee, employee_name: "Jane Doe", tenant_id: TENANT, status: "draft", results });
      expect(r.status, JSON.stringify(r.json)).toBeGreaterThanOrEqual(400);
    });
  });

  describe("supervisor feedback", () => {
    it("accepts feedback and keeps it unreadable to the employee who wrote it", async () => {
      const body = { answers: [{ category: "Leadership & Communication", description: "d", weight: 15, score: 10, feedback: "good" }], generalFeedback: "staging check", totalScore: 10 };
      const r = await api("employee", "POST", "/supervisor-feedback", body);
      expect([200, 201]).toContain(r.status);
      expect(r.json.total_score).toBe(10);
      const read = await rest("employee", "GET", "supervisor_feedback?select=id");
      expect(read.json).toEqual([]);
    });
  });
});
