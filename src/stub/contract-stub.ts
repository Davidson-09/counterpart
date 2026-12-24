import http from "node:http";
import type { AddressInfo } from "node:net";

type Row = Record<string, any>;
export type Fixtures = { users: Record<string, { id: string; email: string }>; tables: Record<string, Row[]> };
export type ContractStub = {
  url: string;
  /** Logical data writes the API performed, in the same shape the web observer records. */
  writes: { op: string; body: unknown }[];
  /** "METHOD /path" of anything the contract does not define. */
  unhandled: string[];
  /** Back to the fixtures, so one spec's writes are never another spec's data. */
  reset(): void;
  stop(): Promise<void>;
};

/** The server clock, frozen to the same instant the web stub gives new rows. */
const NOW = "2026-06-15T10:00:00.000Z";

/**
 * The mobile API of Slice A, implemented over the same fixtures the web stub serves.
 * For this app the real BFF does not exist yet (the factory would generate it); this is its reference behaviour.
 */
export async function startContractStub(fx: Fixtures): Promise<ContractStub> {
  let tables = structuredClone(fx.tables);
  const stub: ContractStub = {
    url: "",
    writes: [],
    unhandled: [],
    reset: () => {
      tables = structuredClone(fx.tables);
      stub.writes.length = 0;
      stub.unhandled.length = 0;
    },
    stop: () => new Promise((r) => server.close(() => r())),
  };

  const server = http.createServer(async (req, res) => {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? {} : { "content-type": "application/json; charset=utf-8" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const url = new URL(req.url ?? "/", "http://stub");
    const method = req.method ?? "GET";
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : undefined;

    const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ""));
    const user = m ? fx.users[m[1]!.trim()] : undefined;
    const path = url.pathname.replace(/^\/mobile\/v1/, "");
    const known = path === "/me" || path === "/appraisals" || /^\/appraisals\/[^/]+(\/submit)?$/.test(path) || path === "/supervisor-feedback";
    if (!known || !url.pathname.startsWith("/mobile/v1")) {
      stub.unhandled.push(`${method} ${url.pathname}`);
      return send(404, { error: "no such operation" });
    }
    if (!user) return send(401, { error: "unauthenticated" });
    const profile = tables.profiles!.find((p) => p.user_id === user.id);
    if (!profile) return send(403, { error: "profile-not-found" });

    if (method === "GET" && path === "/me") {
      const tenant = tables.tenants!.find((t) => t.id === profile.tenant_id);
      return send(200, {
        user_id: profile.user_id,
        first_name: profile.first_name,
        middle_name: profile.middle_name,
        last_name: profile.last_name,
        email: profile.email,
        role: profile.role,
        department: profile.department,
        supervisor: profile.supervisor,
        job_description: profile.job_description,
        tenant: { id: profile.tenant_id, name: tenant?.name ?? null },
      });
    }

    const mine = () => tables.appraisals!.filter((a) => a.employee_id === user.id && a.tenant_id === profile.tenant_id);
    if (method === "GET" && path === "/appraisals") {
      return send(200, [...mine()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))));
    }
    const one = /^\/appraisals\/([^/]+)$/.exec(path);
    if (method === "GET" && one) {
      // Anything in the caller's tenant may exist; who may read it is the employee, their supervisor, and HR or an admin.
      const a = tables.appraisals!.find((x) => String(x.id) === one[1] && x.tenant_id === profile.tenant_id);
      if (!a) return send(404, { error: "not-found" });
      const hrOrAdmin = ["hr", "admin", "head_of_operations"].includes(String(profile.role ?? "").toLowerCase());
      if (a.employee_id !== user.id && a.supervisor_id !== user.id && !hrOrAdmin) return send(403, { error: "forbidden" });
      const sup = tables.profiles!.find((p) => p.user_id === a.supervisor_id && p.tenant_id === profile.tenant_id);
      const supervisorName = sup ? [sup.first_name, sup.middle_name, sup.last_name].filter(Boolean).join(" ") || null : null;
      // The web's review check is a database function the fixtures do not seed, so the web never offers review here; same answer.
      return send(200, { ...a, supervisor_name: supervisorName, can_review: false });
    }

    // The writes below log the same effects, in the same shapes, as the web's server actions.
    const draftFilter = (id: unknown) => ({ id: `eq.${id}`, status: "eq.draft", tenant_id: `eq.${profile.tenant_id}` });

    if (method === "POST" && path === "/appraisals") {
      if (typeof body?.appraisalPeriod !== "string" || !Array.isArray(body?.results?.self_appraisal)) return send(422, { error: "invalid-draft" });
      const existing = body.id === undefined ? undefined : mine().find((x) => x.id === body.id);
      if (body.id !== undefined && !existing) return send(404, { error: "not-found" });
      if (existing && existing.status !== "draft") return send(409, { error: "not-a-draft" });
      const name = `${profile.first_name || ""}${profile.middle_name ? ` ${profile.middle_name}` : ""} ${profile.last_name || ""}`.replace(/\s+/g, " ").trim();
      // Serialising drops what the profile lacks, so an update leaves those columns as they were (as on web).
      const set: Row = JSON.parse(
        JSON.stringify({
          ...existing,
          employee_id: user.id,
          employee_name: name,
          department: profile.department || undefined,
          supervisor_id: profile.supervisor || undefined,
          appraisal_period: body.appraisalPeriod,
          results: { self_appraisal: body.results.self_appraisal, comments: body.results.comments },
          status: "draft",
          tenant_id: profile.tenant_id,
          created_at: existing ? existing.created_at : NOW,
          updated_at: NOW,
        }),
      );
      if (existing) {
        stub.writes.push({ op: "appraisals.update", body: { where: draftFilter(existing.id), set } });
        return send(200, Object.assign(existing, set));
      }
      const rows = tables.appraisals!;
      const row = { ...set, id: Math.max(0, ...rows.map((r) => r.id)) + 1 };
      rows.push(row);
      stub.writes.push({ op: "appraisals.insert", body: set });
      return send(200, row);
    }

    const submit = /^\/appraisals\/([^/]+)\/submit$/.exec(path);
    if (method === "POST" && submit) {
      const a = mine().find((x) => String(x.id) === submit[1]);
      if (!a) return send(404, { error: "not-found" });
      if (a.status !== "draft") return send(409, { error: "not-a-draft" });
      const set = { status: "submitted", submitted_at: NOW, updated_at: NOW };
      Object.assign(a, set);
      stub.writes.push({ op: "appraisals.update", body: { where: draftFilter(a.id), set } });
      if (a.supervisor_id) {
        const notification = {
          user_id: a.supervisor_id,
          message: `${a.employee_name} has submitted an appraisal for your review`,
          link: null,
          is_read: false,
          notification_type: "appraisal_submitted",
          reference_id: String(a.id),
        };
        (tables.notifications ??= []).push(notification);
        stub.writes.push({ op: "notifications.insert", body: notification });
      }
      return send(200, a);
    }

    if (method === "POST" && path === "/supervisor-feedback") {
      if (!(body?.totalScore <= 100)) return send(422, { error: "total-score-above-100" });
      const row = {
        tenant_id: profile.tenant_id,
        employee_id: user.id,
        department: profile.department ?? null,
        answers: body.answers ?? [],
        general_feedback: body.generalFeedback,
        total_score: body.totalScore,
      };
      const rows = (tables.supervisor_feedback ??= []);
      const id = rows.length ? Math.max(...rows.map((r) => r.id)) + 1 : 1;
      rows.push({ id, ...row });
      stub.writes.push({ op: "supervisor_feedback.insert", body: row });
      return send(201, { id, general_feedback: row.general_feedback, total_score: row.total_score });
    }

    stub.unhandled.push(`${method} ${url.pathname}`);
    return send(405, { error: "method not allowed" });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  stub.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stub;
}
