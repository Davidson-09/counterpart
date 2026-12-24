import pg from "pg";
import type { Db, Query } from "./store";

/** Any Postgres, by connection string (postgres://user:pass@host/db). The caller closes it with end(). */
export function connectPostgres(url: string): Db & { end(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  return {
    async transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const out = await fn({ query: async (sql, params) => ({ rows: (await c.query(sql, params as unknown[])).rows }) } as Query);
        await c.query("commit");
        return out;
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
    end: () => pool.end(),
  };
}
