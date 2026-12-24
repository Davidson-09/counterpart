/**
 * The "store": where Counterpart keeps its records (board, ledger, audit log). Everything goes through a tenant handle,
 * so a record belongs to one account and no other account can see, change or delete it.
 * Two stores: in memory (tests, single use) and Postgres. Any Postgres works: give it a connection that can run a transaction.
 * In Postgres the database enforces the separation itself (row level security), so a query that forgets the filter still sees nothing.
 */
export type Json = unknown;
export interface TenantStore {
  put(collection: string, id: string, value: Json): Promise<void>;
  get(collection: string, id: string): Promise<Json | null>;
  list(collection: string): Promise<Json[]>;
  delete(collection: string, id: string): Promise<void>;
}
export interface Store { tenant(id: string): TenantStore }

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export function checkName(kind: string, v: string): string {
  if (!SAFE.test(v) || v.includes("..")) throw new Error(`${kind} ${JSON.stringify(v)} is not allowed: use letters, digits, dot, dash or underscore (max 64).`);
  return v;
}

export function memoryStore(): Store {
  const data = new Map<string, Json>();
  const key = (t: string, c: string, id: string) => JSON.stringify([t, c, id]);
  return {
    tenant(raw) {
      const t = checkName("Tenant id", raw);
      return {
        async put(c, id, v) { data.set(key(t, checkName("Collection", c), checkName("Id", id)), structuredClone(v)); },
        async get(c, id) { const v = data.get(key(t, c, id)); return v === undefined ? null : structuredClone(v); },
        async list(c) { return [...data].filter(([k]) => { const [kt, kc] = JSON.parse(k); return kt === t && kc === c; }).map(([, v]) => structuredClone(v)); },
        async delete(c, id) { data.delete(key(t, c, id)); },
      };
    },
  };
}

/** What a Postgres connection must offer: run several statements on one connection inside a transaction. PGlite fits as it is. */
export type Query = { query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> };
export interface Db { transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> }

export const SCHEMA: string[] = [
  `create table if not exists records (
    tenant_id text not null, collection text not null, id text not null, value jsonb not null,
    primary key (tenant_id, collection, id))`,
  "alter table records enable row level security",
  "alter table records force row level security",
  `do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'counterpart_app') then create role counterpart_app nologin; end if;
  end $$`,
  "grant select, insert, update, delete on records to counterpart_app",
  "drop policy if exists tenant_only on records",
  `create policy tenant_only on records to counterpart_app
    using (tenant_id = nullif(current_setting('app.tenant', true), ''))
    with check (tenant_id = nullif(current_setting('app.tenant', true), ''))`,
];

export type PgStore = Store & { rawAsRestrictedRole(sql: string, tenant?: string): Promise<Record<string, unknown>[]> };

export async function pgStore(db: Db): Promise<PgStore> {
  await db.transaction(async (q) => { for (const stmt of SCHEMA) await q.query(stmt); });
  /** Run as the restricted role with the tenant set, so the database's own rule applies to every statement. */
  const as = <T>(tenant: string | null, fn: (q: Query) => Promise<T>) =>
    db.transaction(async (q) => {
      await q.query("set local role counterpart_app");
      await q.query("select set_config('app.tenant', $1, true)", [tenant ?? ""]);
      return fn(q);
    });
  return {
    tenant(raw) {
      const t = checkName("Tenant id", raw);
      return {
        put: (c, id, v) => as(t, async (q) => { await q.query("insert into records values ($1,$2,$3,$4::jsonb) on conflict (tenant_id, collection, id) do update set value = excluded.value", [t, checkName("Collection", c), checkName("Id", id), JSON.stringify(v)]); }),
        get: (c, id) => as(t, async (q) => (await q.query<{ value: Json }>("select value from records where tenant_id=$1 and collection=$2 and id=$3", [t, c, id])).rows[0]?.value ?? null),
        list: (c) => as(t, async (q) => (await q.query<{ value: Json }>("select value from records where tenant_id=$1 and collection=$2 order by id", [t, c])).rows.map((r) => r.value)),
        delete: (c, id) => as(t, async (q) => { await q.query("delete from records where tenant_id=$1 and collection=$2 and id=$3", [t, c, id]); }),
      };
    },
    rawAsRestrictedRole: (sql, tenant) => as(tenant ?? null, async (q) => (await q.query(sql)).rows),
  };
}
