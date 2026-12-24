import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";

/**
 * Stand-ins for the outside services a web app calls (a payment service, email, storage). They live in the manifest as plain data, so a
 * person can read, correct and approve them. The app's outgoing web requests to a listed host are sent here (see src/web/guard.cjs);
 * the phone never sees them. Three kinds of answer: a fixed body, a collection that remembers what was made, and a log-only call.
 */
export const servicesSchema = z.array(z.object({
  name: z.string().min(1),
  hosts: z.array(z.string().min(1)).min(1),
  responses: z.array(z.object({
    /** "METHOD /path": ":name" matches one segment, "*" matches one segment (or the rest, last). The query string is ignored. */
    match: z.string().regex(/^[A-Z]+ \//, 'a match looks like "GET /v1/prices"'),
    status: z.number().int().optional(),
    /** A fixed JSON answer. */
    body: z.unknown().optional(),
    /** Remember what a POST sends in this collection and answer with it (given an id). */
    create: z.string().optional(),
    /** Answer one remembered item (by the :id in the path, or the last segment). */
    from: z.string().optional(),
    /** Answer a list of everything remembered in this collection. */
    list: z.string().optional(),
    /** Only note the call and answer an empty success (an email sent, an event tracked). */
    log: z.boolean().optional(),
  }).refine((r) => r.body !== undefined || r.create || r.from || r.list || r.log, { message: "an entry needs an answer: body, create, from, list or log" })).default([]),
})).default([]);
export type ServiceDefs = z.infer<typeof servicesSchema>;

export type Call = { service: string; host: string; method: string; path: string; body?: unknown };
export type Services = {
  port: number;
  /** host -> "127.0.0.1:port" for every host a service claims. */
  map(): Record<string, string>;
  calls(): Call[];
  /** Calls to a claimed host that no entry answers. */
  unmatched(): Call[];
  /** Discovery only: calls to hosts no service claims. */
  discovered(): Call[];
  /** Names of the services called since the last drain. */
  drainCalls(): string[];
  /** Forget remembered items and the call logs. */
  reset(): void;
  stop(): Promise<void>;
};

const matches = (pattern: string, path: string): Record<string, string> | null => {
  const p = pattern.split("/").filter(Boolean), x = path.split("/").filter(Boolean), params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i] === "*" && i === p.length - 1) return x.length > i ? params : null;
    if (x[i] === undefined) return null;
    if (p[i]!.startsWith(":")) params[p[i]!.slice(1)] = x[i]!;
    else if (p[i] !== "*" && p[i] !== x[i]) return null;
  }
  return p.length === x.length ? params : null;
};

const readBody = (req: IncomingMessage): Promise<string> => new Promise((res) => { let t = ""; req.on("data", (d) => (t += d)); req.on("end", () => res(t)); });
const parseBody = (text: string, type: string): unknown => {
  if (!text) return undefined;
  if (/json/i.test(type)) { try { return JSON.parse(text); } catch { return text; } }
  if (/x-www-form-urlencoded/i.test(type)) return Object.fromEntries(new URLSearchParams(text));
  return text;
};

const fill = (v: unknown, vars: Record<string, string>): unknown =>
  typeof v === "string" ? Object.entries(vars).reduce((t, [k, x]) => t.replaceAll(`{{${k}}}`, x), v)
  : Array.isArray(v) ? v.map((x) => fill(x, vars))
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)])) : v;

/** `vars`: {{name}} in an answer's text becomes the value (the app's own address, for a link the app sends the browser to). */
export async function startServices(defs: ServiceDefs, o: { discover?: boolean; vars?: Record<string, string> } = {}): Promise<Services> {
  const byHost = new Map<string, ServiceDefs[number]>();
  for (const d of defs) for (const h of d.hosts) byHost.set(h.toLowerCase(), d);
  const made = new Map<string, Record<string, unknown>[]>();
  let calls: Call[] = [], unmatched: Call[] = [], discovered: Call[] = [], undrained = new Set<string>();

  const server = createServer(async (req, res) => {
    const host = String(req.headers["x-cp-host"] ?? req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    const url = new URL(req.url ?? "/", "http://x");
    const method = (req.method ?? "GET").toUpperCase();
    const body = parseBody(await readBody(req), String(req.headers["content-type"] ?? ""));
    const send = (status: number, payload: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(payload)); };
    const svc = byHost.get(host);
    const call = (service: string): Call => ({ service, host, method, path: url.pathname, ...(body !== undefined ? { body } : {}) });
    if (!svc) {
      if (o.discover) { discovered.push(call("(none)")); return send(200, {}); }
      return send(502, { error: { message: `Counterpart has no stand-in for ${host}.` } });
    }
    const c = call(svc.name); calls.push(c); undrained.add(svc.name);
    for (const r of svc.responses) {
      const [m, ...rest] = r.match.split(" ");
      if (m !== method) continue;
      const params = matches(rest.join(" "), url.pathname);
      if (!params) continue;
      if (r.create) {
        const list = made.get(r.create) ?? []; made.set(r.create, list);
        const item = { id: `${r.create}_${list.length + 1}`, ...(typeof body === "object" && body ? (body as object) : {}) };
        list.push(item); return send(r.status ?? 200, item);
      }
      if (r.from) {
        const id = params.id ?? url.pathname.split("/").filter(Boolean).pop();
        const item = (made.get(r.from) ?? []).find((x) => x.id === id);
        return item ? send(r.status ?? 200, item) : send(404, { error: { message: `${svc.name}: no ${r.from} with id ${id}` } });
      }
      if (r.list) return send(r.status ?? 200, { object: "list", data: made.get(r.list) ?? [], has_more: false, url: url.pathname });
      if (r.body !== undefined) return send(r.status ?? 200, fill(r.body, o.vars ?? {}));
      return send(r.status ?? 200, {});
    }
    unmatched.push(c);
    send(404, { error: { message: `Counterpart stand-in "${svc.name}" has no answer for ${method} ${url.pathname}. Add an entry to the manifest.` } });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    map: () => Object.fromEntries([...byHost.keys()].map((h) => [h, `127.0.0.1:${port}`])),
    calls: () => calls, unmatched: () => unmatched, discovered: () => discovered,
    drainCalls: () => { const n = [...undrained]; undrained = new Set(); return n; },
    reset: () => { made.clear(); calls = []; unmatched = []; discovered = []; undrained = new Set(); },
    stop: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }),
  };
}
