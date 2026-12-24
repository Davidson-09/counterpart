import { chromium, type Browser } from "@playwright/test";
import { createServer } from "node:net";
import type { ObserveTarget, WriteOp } from "../observer/record";
import { startWeb, type WebHandle } from "../web/run-web";
import { startPostgres, type PrivatePostgres } from "./postgres";

/**
 * The frozen instant for the stranger app. It has to be later than the real time of any run: the app's session cookie
 * expires 30 days after "now" by this clock, and the browser judges expiry by the real one (see PHASE4.md, U2).
 */
export const STRANGER_NOW = "2027-06-15T10:00:00.000Z";
const ROOT = ".work/stranger-ref";
/** The tables the screens read or write. A change to any of them is a write the phone has to make. */
const TABLES = ["users", "customers", "invoices", "revenue"];

export type Stranger = {
  target: ObserveTarget;
  pg: PrivatePostgres;
  web: WebHandle;
  /** The database writes since the last call, read at once (the same as target.drainWrites, for callers that cannot wait). */
  drainWritesNow(): WriteOp[];
  close(): Promise<void>;
};

const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); s.on("error", rej); });
const lit = (v: unknown) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

type Row = Record<string, any>;
const key = (t: string, r: Row) => (t === "revenue" ? r.month : r.id);

/** Writes between two snapshots, as `<table>.insert|update|delete` in the shape the Supabase-stub targets use. */
export function diffTables(before: Record<string, Row[]>, after: Record<string, Row[]>): WriteOp[] {
  const out: WriteOp[] = [];
  for (const t of TABLES) {
    const was = new Map((before[t] ?? []).map((r) => [key(t, r), r]));
    const now = new Map((after[t] ?? []).map((r) => [key(t, r), r]));
    const idCol = t === "revenue" ? "month" : "id";
    for (const [k, r] of now) {
      const old = was.get(k);
      if (!old) {
        const { [idCol]: _id, ...body } = r;
        out.push({ op: `${t}.insert`, body: t === "revenue" ? r : body });
      } else {
        const set = Object.fromEntries(Object.entries(r).filter(([c, v]) => JSON.stringify(v) !== JSON.stringify(old[c])));
        if (Object.keys(set).length) out.push({ op: `${t}.update`, body: { where: { [idCol]: `eq.${k}` }, set } });
      }
    }
    for (const [k] of was) if (!now.has(k)) out.push({ op: `${t}.delete`, body: { where: { [idCol]: `eq.${k}` }, set: null } });
  }
  return out;
}

/** Start the stranger app on a private database and describe it to the observer. */
export async function bootStranger(): Promise<Stranger> {
  const seed = await import(/* @vite-ignore */ `${process.cwd()}/${ROOT}/app/lib/placeholder-data.ts`);
  const people = seed.users as { id: string; name: string; email: string; password: string }[];
  const pg = await startPostgres({ dir: ".work/pg-stranger" });
  // The app's /seed creates this extension from four queries at once, which collide on a fresh database (PHASE4.md, U1).
  pg.sql('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
  const port = await freePort();
  const web = await startWeb({ webRoot: ROOT, backendUrl: "http://127.0.0.1:1", port, fixedNow: STRANGER_NOW, env: { POSTGRES_URL: pg.url, AUTH_SECRET: "counterpart-local-run-secret", AUTH_URL: `http://localhost:${port}`, AUTH_TRUST_HOST: "true" } });
  const seeded = await fetch(`${web.url}/seed`);
  if (!seeded.ok) throw new Error(`seed failed: ${seeded.status} ${(await seeded.text()).slice(0, 300)}`);
  const browser: Browser = await chromium.launch();

  // Invoice ids are random in the app's own seed; give them fixed ones so a trace names the same row every run.
  const invoiceId = (i: number) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
  const resetInvoices = () => {
    pg.sql("TRUNCATE invoices");
    const values = (seed.invoices as Row[]).map((r, i) => `('${invoiceId(i)}', ${lit(r.customer_id)}, ${lit(r.amount)}, ${lit(r.status)}, ${lit(r.date)})`).join(",");
    pg.sql(`INSERT INTO invoices (id, customer_id, amount, status, date) VALUES ${values}`);
  };
  const snapshot = () => Object.fromEntries(TABLES.map((t) => [t, pg.rows(`SELECT ${t === "users" ? "id, name, email" : "*"} FROM ${t} ORDER BY ${t === "revenue" ? "month" : "id"}`)]));
  let last = snapshot();
  resetInvoices();
  last = snapshot();

  const drainNow = () => {
    const now = snapshot();
    const writes = diffTables(last, now);
    last = now;
    return writes;
  };

  const bySlug = new Map(people.map((p) => [p.name.toLowerCase(), p]));
  const target: ObserveTarget = {
    url: web.url,
    now: STRANGER_NOW,
    fixtures: { tables: { users: people.map(({ password: _p, ...p }) => p), customers: seed.customers, invoices: seed.invoices } },
    // This app has no `main` landmark. The screen is the content beside the side menu (a phone has its own navigation), or the whole page where there is no menu (sign-in).
    // The search box waits 300 ms after the last key before it searches.
    quietMs: 1200,
    region: (page) => page.locator("div.grow.p-6, body:not(:has(div.grow.p-6))").first(),
    reset() {
      resetInvoices();
      last = snapshot();
    },
    async drainWrites() {
      return drainNow();
    },
    async openAs(as) {
      const person = bySlug.get(as);
      if (!person) throw new Error(`no seeded person named ${as}`);
      const ctx = await browser.newContext({ timezoneId: "Africa/Lagos" });
      const page = await ctx.newPage();
      // Not a frozen clock: the search box counts its pause with Date.now(), and a frozen one never lets it pass (PHASE4.md, U9).
      await page.clock.setSystemTime(new Date(STRANGER_NOW));
      await page.goto(`${web.url}/login`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.getByLabel("Email").fill(person.email);
      await page.getByLabel("Password").fill(person.password);
      await page.getByRole("button", { name: /log in/i }).click();
      // A failed sign-in lands on /login?callbackUrl=…/dashboard, which also contains "dashboard": look at the path.
      await page.waitForURL((u) => u.pathname.startsWith("/dashboard"), { timeout: 90_000 });
      last = snapshot();
      return { page, close: () => ctx.close() };
    },
  };
  return {
    target,
    pg,
    web,
    drainWritesNow: drainNow,
    async close() {
      await browser.close();
      await web.stop();
      await pg.stop();
    },
  };
}
