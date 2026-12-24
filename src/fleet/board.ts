import { PGlite } from "@electric-sql/pglite";
import { checkName } from "../store/store";

/**
 * The claim board: a Postgres queue with leases. Workers claim the paths a task will touch; overlapping claims are
 * refused; a claim that is not renewed expires and frees its paths. Runs on PGlite (real Postgres, in process) for
 * Phase 0; the SQL is plain Postgres so the same board moves to a hosted database in the alpha.
 */

export type ClaimResult = { ok: true; claimId: number } | { ok: false; heldBy: string };
export type Assignment = { taskId: string; worker: string; claimId: number; paths: string[]; brief: string | null; specs: string[] };
export type TaskStatus = { id: string; title: string; state: "pending" | "claimed" | "expired" | "done"; worker: string | null };

type Tx = Pick<PGlite, "query">;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS claims (
    id serial PRIMARY KEY,
    tenant_id text NOT NULL DEFAULT current_setting('app.tenant'),
    worker text NOT NULL,
    lease_expires timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'active')`,
  `CREATE TABLE IF NOT EXISTS claim_paths (
    claim_id int NOT NULL REFERENCES claims(id),
    tenant_id text NOT NULL DEFAULT current_setting('app.tenant'),
    path text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tasks (
    tenant_id text NOT NULL DEFAULT current_setting('app.tenant'),
    id text NOT NULL,
    seq serial,
    title text NOT NULL,
    paths text[] NOT NULL,
    brief text,
    specs text[] NOT NULL DEFAULT '{}',
    state text NOT NULL DEFAULT 'pending',
    claim_id int REFERENCES claims(id),
    worker text,
    PRIMARY KEY (tenant_id, id))`,
  `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'counterpart_board') THEN CREATE ROLE counterpart_board NOLOGIN; END IF; END $$`,
  "GRANT SELECT, INSERT, UPDATE, DELETE ON claims, claim_paths, tasks TO counterpart_board",
  "GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO counterpart_board",
  ...["claims", "claim_paths", "tasks"].flatMap((t) => [
    `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`,
    `DROP POLICY IF EXISTS tenant_only ON ${t}`,
    `CREATE POLICY tenant_only ON ${t} TO counterpart_board USING (tenant_id = nullif(current_setting('app.tenant', true), '')) WITH CHECK (tenant_id = nullif(current_setting('app.tenant', true), ''))`,
  ]),
];

const norm = (p: string) => p.replace(/\/+$/, "");
const iso = (d: Date) => d.toISOString();

async function tryClaim(tx: Tx, a: { worker: string; paths: string[]; leaseMs: number; now: Date }): Promise<ClaimResult> {
  const paths = a.paths.map(norm);
  // Two paths overlap when they are equal or one is a directory containing the other. starts_with, not LIKE,
  // so underscores and percent signs in file names are literal.
  const conflict = await tx.query<{ worker: string }>(
    `SELECT c.worker FROM claim_paths cp JOIN claims c ON c.id = cp.claim_id
     WHERE c.status = 'active' AND c.lease_expires > $1::timestamptz
       AND EXISTS (SELECT 1 FROM unnest($2::text[]) p
                   WHERE cp.path = p OR starts_with(cp.path, p || '/') OR starts_with(p, cp.path || '/'))
     ORDER BY c.id LIMIT 1`,
    [iso(a.now), paths],
  );
  if (conflict.rows[0]) return { ok: false, heldBy: conflict.rows[0].worker };
  const ins = await tx.query<{ id: number }>(`INSERT INTO claims (worker, lease_expires) VALUES ($1, $2::timestamptz) RETURNING id`, [a.worker, iso(new Date(a.now.getTime() + a.leaseMs))]);
  const claimId = ins.rows[0]!.id;
  await tx.query(`INSERT INTO claim_paths (claim_id, path) SELECT $1, unnest($2::text[])`, [claimId, paths]);
  return { ok: true, claimId };
}

/**
 * The claim board. Several accounts can share one database: every row carries its account, and the database itself (row
 * level security, as a restricted role) shows an account only its own tasks, claims and paths. The default account is "default".
 */
export async function openBoard(o: { db?: PGlite; tenant?: string } = {}) {
  const tenant = checkName("Tenant id", o.tenant ?? "default");
  const owned = !o.db;
  const db = o.db ?? new PGlite();
  await db.transaction(async (tx) => { for (const stmt of SCHEMA) await tx.query(stmt); });
  /** Run as the restricted role with this account set, so the database applies its own rule to every statement. */
  const scoped = <T,>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await tx.query("SET LOCAL ROLE counterpart_board");
      await tx.query("SELECT set_config('app.tenant', $1, true)", [tenant]);
      return fn(tx);
    });
  // One writer at a time, as a hosted Postgres would need: the lock makes check-then-insert atomic.
  const serial = <T,>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    scoped(async (tx) => {
      await tx.query(`LOCK TABLE claims, claim_paths, tasks IN EXCLUSIVE MODE`);
      return fn(tx);
    });

  return {
    close: async () => { if (owned) await db.close(); },

    claim: (a: { worker: string; paths: string[]; leaseMs: number; now: Date }): Promise<ClaimResult> => serial((tx) => tryClaim(tx, a)),

    async heartbeat(a: { claimId: number; worker: string; leaseMs: number; now: Date }): Promise<boolean> {
      const r = await scoped((tx) => tx.query(
        `UPDATE claims SET lease_expires = $3::timestamptz
         WHERE id = $1 AND worker = $2 AND status = 'active' AND lease_expires > $4::timestamptz RETURNING id`,
        [a.claimId, a.worker, iso(new Date(a.now.getTime() + a.leaseMs)), iso(a.now)],
      ));
      return r.rows.length === 1;
    },

    async release(a: { claimId: number; worker: string }): Promise<boolean> {
      const r = await scoped((tx) => tx.query(`UPDATE claims SET status = 'released' WHERE id = $1 AND worker = $2 AND status = 'active' RETURNING id`, [a.claimId, a.worker]));
      return r.rows.length === 1;
    },

    async enqueue(t: { id: string; title: string; paths: string[]; brief?: string; specs?: string[] }): Promise<void> {
      await scoped((tx) => tx.query(`INSERT INTO tasks (id, title, paths, brief, specs) VALUES ($1, $2, $3::text[], $4, $5::text[])`, [t.id, t.title, t.paths.map(norm), t.brief ?? null, t.specs ?? []]));
    },

    /** The next task this worker can take without overlapping anyone, claimed for it. Null if there is none. */
    next: (a: { worker: string; leaseMs: number; now: Date }): Promise<Assignment | null> =>
      serial(async (tx) => {
        // Tasks whose lease ran out go back to the queue.
        await tx.query(
          `UPDATE claims SET status = 'expired' WHERE status = 'active' AND lease_expires <= $1::timestamptz`,
          [iso(a.now)],
        );
        await tx.query(
          `UPDATE tasks SET state = 'pending', claim_id = NULL, worker = NULL
           WHERE state = 'claimed' AND claim_id IN (SELECT id FROM claims WHERE status <> 'active')`,
        );
        const pending = await tx.query<{ id: string; paths: string[]; brief: string | null; specs: string[] }>(`SELECT id, paths, brief, specs FROM tasks WHERE state = 'pending' ORDER BY seq`);
        for (const t of pending.rows) {
          const c = await tryClaim(tx, { worker: a.worker, paths: t.paths, leaseMs: a.leaseMs, now: a.now });
          if (!c.ok) continue;
          await tx.query(`UPDATE tasks SET state = 'claimed', claim_id = $2, worker = $3 WHERE id = $1`, [t.id, c.claimId, a.worker]);
          return { taskId: t.id, worker: a.worker, claimId: c.claimId, paths: t.paths, brief: t.brief, specs: t.specs };
        }
        return null;
      }),

    /** Mark a task done and free its paths. Only the worker that holds the task can. */
    complete: (a: { taskId: string; worker: string }): Promise<boolean> =>
      serial(async (tx) => {
        const t = await tx.query<{ claim_id: number }>(`SELECT claim_id FROM tasks WHERE id = $1 AND state = 'claimed' AND worker = $2`, [a.taskId, a.worker]);
        if (!t.rows[0]) return false;
        await tx.query(`UPDATE claims SET status = 'released' WHERE id = $1`, [t.rows[0].claim_id]);
        await tx.query(`UPDATE tasks SET state = 'done', claim_id = NULL WHERE id = $1`, [a.taskId]);
        return true;
      }),

    async status(now: Date): Promise<TaskStatus[]> {
      const r = await scoped((tx) => tx.query<{ id: string; title: string; state: string; worker: string | null; live: boolean | null }>(
        `SELECT t.id, t.title, t.state, t.worker, (c.status = 'active' AND c.lease_expires > $1::timestamptz) AS live
         FROM tasks t LEFT JOIN claims c ON c.id = t.claim_id ORDER BY t.seq`,
        [iso(now)],
      ));
      return r.rows.map((t) => ({ id: t.id, title: t.title, state: (t.state === "claimed" && !t.live ? "expired" : t.state) as TaskStatus["state"], worker: t.worker }));
    },
  };
}

export type Board = Awaited<ReturnType<typeof openBoard>>;
