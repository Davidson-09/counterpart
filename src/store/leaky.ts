import { checkName, type Db, type Json, type Store } from "./store";

/**
 * A store with the classic mistake: reads forget to filter by tenant, and nothing in the database backs it up.
 * Used only by the test that proves the tenant-separation check catches this.
 */
export async function leakyStoreForTest(db: Db): Promise<Store> {
  await db.transaction(async (q) => { await q.query("create table records (tenant_id text, collection text, id text, value jsonb, primary key (collection, id))"); });
  const run = <T>(fn: (q: import("./store").Query) => Promise<T>) => db.transaction(fn);
  return {
    tenant(raw) {
      const t = checkName("Tenant id", raw);
      return {
        put: (c, id, v) => run(async (q) => { await q.query("insert into records values ($1,$2,$3,$4::jsonb) on conflict (collection, id) do update set value = excluded.value", [t, c, id, JSON.stringify(v)]); }),
        get: (c, id) => run(async (q) => ((await q.query<{ value: Json }>("select value from records where collection=$1 and id=$2", [c, id])).rows[0]?.value ?? null)),
        list: (c) => run(async (q) => (await q.query<{ value: Json }>("select value from records where collection=$1", [c])).rows.map((r) => r.value)),
        delete: (c, id) => run(async (q) => { await q.query("delete from records where collection=$1 and id=$2", [c, id]); }),
      };
    },
  };
}
