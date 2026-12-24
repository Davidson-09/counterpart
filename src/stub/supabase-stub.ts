import http from "node:http";
import type { AddressInfo } from "node:net";

type Row = Record<string, unknown>;
export type Seed = {
  /** bearer token -> user */
  users: Record<string, { id: string; email: string }>;
  tables: Record<string, Row[]>;
  /** Column defaults the real table applies on insert (for example status = "pending"), by table. What the caller sends wins. */
  defaults?: Record<string, Row>;
  /** rpc name -> value (or function of the JSON args) */
  rpc?: Record<string, unknown | ((args: unknown) => unknown)>;
  /** Names of rpcs that change data in the real database. A call is recorded as a write (kind "call", table = the rpc name). */
  rpcWrites?: string[];
  /** Path prefixes that are known, harmless noise (e.g. "/realtime/"). Still answered 404. */
  ignore?: string[];
};
export type WriteEffect = { table: string; kind: "insert" | "update" | "delete" | "upsert" | "call"; filter: Record<string, string>; body: unknown };
export type Stub = {
  url: string;
  port: number;
  /** "METHOD /path" for anything the stub could not answer. A passing run has none. */
  unhandled: string[];
  /** Requests to paths listed in Seed.ignore. */
  ignored: string[];
  /** Embedded-resource selects etc. that were ignored, so we can see if they matter. */
  warnings: string[];
  writes: WriteEffect[];
  state(table: string): Row[];
  reset(): void;
  stop(): Promise<void>;
};

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const parseList = (v: string) => splitTop(v.replace(/^\(|\)$/g, "")).map((x) => x.trim().replace(/^"|"$/g, ""));

function cmp(op: string, rowVal: unknown, val: string): boolean {
  if (op === "is") {
    if (val === "null") return rowVal === null || rowVal === undefined;
    return String(rowVal) === val;
  }
  if (rowVal === null || rowVal === undefined) return op === "neq";
  const s = String(rowVal);
  switch (op) {
    case "eq": return s === val;
    case "neq": return s !== val;
    case "gt": case "gte": case "lt": case "lte": {
      const a = Number.isNaN(Number(s)) ? s : Number(s);
      const b = Number.isNaN(Number(val)) ? val : Number(val);
      return op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : a <= b;
    }
    case "like": case "ilike": {
      const re = new RegExp("^" + val.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*") + "$", op === "ilike" ? "i" : "");
      return re.test(s);
    }
    case "in": return parseList(val).includes(s);
    default: return false;
  }
}

function matchOne(row: Row, col: string, expr: string): boolean {
  let neg = false;
  let e = expr;
  if (e.startsWith("not.")) {
    neg = true;
    e = e.slice(4);
  }
  const dot = e.indexOf(".");
  const op = e.slice(0, dot);
  const val = e.slice(dot + 1);
  const r = cmp(op, row[col], val);
  return neg ? !r : r;
}

function matches(row: Row, params: URLSearchParams): boolean {
  for (const [k, v] of params) {
    if (RESERVED.has(k)) continue;
    if (k === "or") {
      const alts = splitTop(v.replace(/^\(|\)$/g, ""));
      const ok = alts.some((alt) => {
        const i = alt.indexOf(".");
        return matchOne(row, alt.slice(0, i), alt.slice(i + 1));
      });
      if (!ok) return false;
      continue;
    }
    if (!matchOne(row, k, v)) return false;
  }
  return true;
}

export async function startStub(seed: Seed, opts: { port?: number } = {}): Promise<Stub> {
  const initial = structuredClone(seed);
  let db = structuredClone(initial.tables);
  const stub: Stub = {
    url: "",
    port: 0,
    unhandled: [],
    ignored: [],
    warnings: [],
    writes: [],
    state: (t) => structuredClone(db[t] ?? []),
    reset() {
      db = structuredClone(initial.tables);
      stub.unhandled.length = 0;
      stub.ignored.length = 0;
      stub.warnings.length = 0;
      stub.writes.length = 0;
    },
    stop: () => new Promise((res) => server.close(() => res())),
  };

  const singular = (t: string) => t.replace(/ies$/, "y").replace(/s$/, "");
  // Which column of a table other tables point at: people are keyed by user_id, everything else by id.
  const keyOf = (t: string) => (t === "profiles" ? "user_id" : "id");
  type Embed = { alias: string; table: string; hint: string | null; inner: string };
  const parseEmbed = (t: string): Embed | null => {
    const m = /^(?:(\w+):)?(\w+)(?:!(\w+))?\((.*)\)$/s.exec(t);
    return m ? { alias: m[1] ?? m[2]!, table: m[2]!, hint: m[3] ?? null, inner: m[4]! } : null;
  };
  /** Resolves one embed for one parent row. A to-one gives the row or null; a to-many gives an array. */
  const resolveEmbed = (parent: string, row: Row, e: Embed): unknown => {
    const target = db[e.table] ?? [];
    let owner: string | null = null;
    let col: string | null = null;
    if (e.hint && e.hint.endsWith("_fkey")) {
      const body = e.hint.slice(0, -"_fkey".length);
      for (const t of [parent, e.table]) {
        if (body.startsWith(t + "_")) {
          owner = t;
          col = body.slice(t.length + 1);
        }
      }
    }
    if (owner === parent && col) return target.find((r) => r[keyOf(e.table)] === row[col!]) ?? null;
    if (owner === e.table && col) return target.filter((r) => r[col!] === row[keyOf(parent)]);
    // no named key: the parent has <singular target>_id or <its last word>_id (to-one), else the target has <singular parent>_id (to-many)
    const one = singular(e.table);
    const toOne = [`${one}_id`, `${one.split("_").pop()}_id`].find((c) => c in row);
    if (toOne) return target.find((r) => r[keyOf(e.table)] === row[toOne]) ?? null;
    const toMany = `${singular(parent)}_id`;
    return target.filter((r) => r[toMany] === row[keyOf(parent)]);
  };
  const project = (rows: Row[], select: string | null, parent = ""): Row[] => {
    if (!select || select === "*") return rows;
    const cols: string[] = [];
    const embeds: Embed[] = [];
    let star = false;
    for (const item of splitTop(select)) {
      const t = item.trim();
      if (t === "*") star = true;
      else if (t.includes("(")) {
        const e = parseEmbed(t);
        if (e && parent) embeds.push(e);
        else stub.warnings.push(`embed ignored: ${t}`);
      } else cols.push(t.includes(":") ? t.split(":")[1]! : t);
    }
    return rows.map((r) => {
      const base: Row = star ? { ...r } : Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]]));
      for (const e of embeds) {
        const v = resolveEmbed(parent, r, e);
        base[e.alias] = Array.isArray(v) ? project(v as Row[], e.inner, e.table) : v ? project([v as Row], e.inner, e.table)[0] : null;
      }
      return base;
    });
  };

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const cors: Record<string, string> = origin
      ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-expose-headers": "content-range", vary: "origin" }
      : {};
    const send = (status: number, body?: unknown, extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...cors, ...(body !== undefined ? { "content-type": "application/json; charset=utf-8" } : {}), ...extra });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...cors,
        "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS",
        "access-control-allow-headers": String(req.headers["access-control-request-headers"] ?? "*"),
        "access-control-max-age": "600",
      });
      return void res.end();
    }

    /** Rows as PostgREST sends them: one object when the client asked for a single row (.single()), else an array. */
    const sendRows = (status: number, rows: Row[], extra: Record<string, string> = {}) => {
      if (String(req.headers.accept ?? "").includes("application/vnd.pgrst.object+json")) {
        if (rows.length !== 1) {
          return send(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `The result contains ${rows.length} rows`, hint: null });
        }
        return send(status, rows[0], extra);
      }
      return send(status, rows, extra);
    };

    const url = new URL(req.url ?? "/", "http://stub");
    const method = req.method ?? "GET";
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : undefined;
    const miss = () => {
      const line = `${method} ${url.pathname}`;
      (seed.ignore?.some((p) => url.pathname.startsWith(p)) ? stub.ignored : stub.unhandled).push(line);
      return send(404, { code: "PGRST205", message: `counterpart stub: no handler for ${method} ${url.pathname}` });
    };

    if (url.pathname === "/auth/v1/user" && method === "GET") {
      const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ""));
      const u = m ? seed.users[m[1]!.trim()] : undefined;
      if (!u) return send(401, { code: 401, error_code: "bad_jwt", msg: "invalid token" });
      return send(200, { id: u.id, email: u.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
    }

    const rpc = /^\/rest\/v1\/rpc\/([^/]+)$/.exec(url.pathname);
    if (rpc) {
      const f = seed.rpc?.[rpc[1]!];
      if (f === undefined) return miss();
      if (seed.rpcWrites?.includes(rpc[1]!)) stub.writes.push({ table: rpc[1]!, kind: "call", filter: {}, body });
      return send(200, typeof f === "function" ? (f as (a: unknown) => unknown)(body) : f);
    }

    const t = /^\/rest\/v1\/([^/]+)$/.exec(url.pathname);
    if (!t || !(t[1]! in db)) return miss();
    const table = t[1]!;
    const rows = db[table]!;
    const prefer = String(req.headers.prefer ?? "");
    const wantRep = prefer.includes("return=representation");
    const select = url.searchParams.get("select");
    const filter = Object.fromEntries([...url.searchParams].filter(([k]) => !RESERVED.has(k)));

    if (method === "GET" || method === "HEAD") {
      let out = rows.filter((r) => matches(r, url.searchParams));
      const total = out.length;
      const order = url.searchParams.get("order");
      if (order) {
        const keys = order.split(",").map((o) => {
          const [col, dir] = o.split(".");
          return { col: col!, dir: dir === "desc" ? -1 : 1 };
        });
        out = [...out].sort((a, b) => {
          for (const { col, dir } of keys) {
            const x = a[col] as any, y = b[col] as any;
            if (x === y) continue;
            return (x < y ? -1 : 1) * dir;
          }
          return 0;
        });
      }
      const off = Number(url.searchParams.get("offset") ?? 0);
      const lim = url.searchParams.get("limit");
      out = out.slice(off, lim ? off + Number(lim) : undefined);
      const range = out.length ? `${off}-${off + out.length - 1}/${total}` : `*/${total}`;
      const extra: Record<string, string> = prefer.includes("count=") ? { "content-range": range } : {};
      if (method === "HEAD") return send(200, undefined, extra);
      return sendRows(200, project(out, select, table), extra);
    }

    if (method === "POST") {
      const incoming: Row[] = Array.isArray(body) ? body : [body];
      const upsert = prefer.includes("resolution=merge-duplicates");
      const conflict = url.searchParams.get("on_conflict") ?? "id";
      const result: Row[] = [];
      for (const inc of incoming) {
        const existing = upsert ? rows.find((r) => inc[conflict] !== undefined && r[conflict] === inc[conflict]) : undefined;
        if (existing) {
          Object.assign(existing, inc);
          result.push({ ...existing });
          continue;
        }
        const row: Row = { ...(initial.defaults?.[table] ?? {}), ...inc };
        const numericIds = rows.map((r) => r.id).filter((x): x is number => typeof x === "number");
        if (row.id === undefined && (numericIds.length > 0 || rows.length === 0)) row.id = (numericIds.length ? Math.max(...numericIds) : 0) + 1;
        // The real tables default created_at to now(); the harness clock is frozen.
        if (row.created_at === undefined && rows.some((r) => "created_at" in r)) row.created_at = "2026-06-15T10:00:00.000Z";
        rows.push(row);
        result.push({ ...row });
      }
      stub.writes.push({ table, kind: upsert ? "upsert" : "insert", filter, body: Array.isArray(body) && body.length !== 1 ? body : incoming[0] });
      return wantRep ? sendRows(201, project(result, select, table)) : send(201);
    }

    if (method === "PATCH") {
      const hit = rows.filter((r) => matches(r, url.searchParams));
      hit.forEach((r) => Object.assign(r, body));
      stub.writes.push({ table, kind: "update", filter, body });
      return wantRep ? sendRows(200, project(hit.map((r) => ({ ...r })), select, table)) : send(204);
    }

    if (method === "DELETE") {
      const hit = rows.filter((r) => matches(r, url.searchParams));
      db[table] = rows.filter((r) => !hit.includes(r));
      stub.writes.push({ table, kind: "delete", filter, body: null });
      return wantRep ? sendRows(200, project(hit, select, table)) : send(204);
    }

    return miss();
  });

  await new Promise<void>((res) => server.listen(opts.port ?? 0, "127.0.0.1", res));
  stub.port = (server.address() as AddressInfo).port;
  stub.url = `http://127.0.0.1:${stub.port}`;
  return stub;
}
