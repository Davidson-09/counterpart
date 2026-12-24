import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { z } from "zod";
import type { ObserveTarget, WriteOp } from "../observer/record";
import { startPostgres, type PrivatePostgres } from "../stranger/postgres";
import { startWeb, type WebHandle } from "../web/run-web";
import { servicesSchema, startServices, type Services } from "./services";

/**
 * Describe a web app in data, not code: where it lives, how its database is built and seeded, how a person signs in, which
 * tables a screen can change. From that the factory starts the app on a private Postgres, signs in through the app's own form,
 * resets to known data between journeys, and reads the writes a step made. A new app needs a manifest, not a new program.
 */
export const manifestSchema = z.object({
  name: z.string().min(1),
  root: z.string().min(1),
  /** Frozen instant; must be later than the real time of any run when the app sets expiring cookies. */
  fixedNow: z.string(),
  env: z.record(z.string(), z.string()),
  database: z.object({
    name: z.string().default("app"),
    /** SQL files, relative to root. A line "--> statement-breakpoint" splits statements (Drizzle); otherwise the file runs whole. */
    migrations: z.array(z.string()),
    /** SQL statements that make the known starting data. "{{bcrypt:text}}" becomes a bcrypt hash made with the app's own bcryptjs. */
    seed: z.array(z.string()),
    /** The tables a screen can change; a change to any of them is a write the phone must make. */
    tables: z.array(z.object({ name: z.string(), key: z.string(), columns: z.array(z.string()).optional() })).min(1),
    /**
     * Tables the app's own sign-in adds rows to that a screen then shows (an activity log that says "You signed in"). The phone signs in
     * through another route that writes nothing, so a recording must not contain them. Rows the sign-in adds to these tables are deleted
     * right after it. Leave out any table that holds the sign-in session itself.
     */
    clearAfterLogin: z.array(z.string()).default([]),
  }),
  login: z.object({ path: z.string(), emailLabel: z.string(), passwordLabel: z.string(), button: z.string(), landsOn: z.string() }),
  people: z.array(z.object({ slug: z.string(), email: z.string(), password: z.string() })).min(1),
  /** CSS for the part of the page that is the screen; the whole page when omitted. */
  region: z.string().optional(),
  quietMs: z.number().optional(),
  /** Stand-ins for the outside services the app calls (payments, email, storage), so its pages render without leaving the machine. */
  services: servicesSchema,
});
export type Manifest = z.infer<typeof manifestSchema>;
type Row = Record<string, unknown>;
type TableDef = Manifest["database"]["tables"][number];

/** Env values may say {{pgUrl}} (the private database's address) or {{baseUrl}} (where the app is served); the run fills them in. */
export function fillEnv(env: Record<string, string>, v: { pgUrl: string; baseUrl: string }): Record<string, string> {
  return Object.fromEntries(Object.entries(env).map(([k, x]) => [k, x.replaceAll("{{pgUrl}}", v.pgUrl).replaceAll("{{baseUrl}}", v.baseUrl)]));
}

export function passwordHashPlaceholders(sql: string[], hash: (plain: string) => string): string[] {
  return sql.map((s) => s.replace(/\{\{bcrypt:([^}]+)\}\}/g, (_m, p: string) => hash(p)));
}

/** SQL that deletes the rows a sign-in added (present after, not before) to the named tables. Nothing for a table that is not named. */
export function loginRowsToClear(tables: TableDef[], before: Record<string, Row[]>, after: Record<string, Row[]>, clear: string[]): string[] {
  const out: string[] = [];
  for (const t of tables.filter((x) => clear.includes(x.name))) {
    const had = new Set((before[t.name] ?? []).map((r) => String(r[t.key])));
    const added = (after[t.name] ?? []).filter((r) => !had.has(String(r[t.key]))).map((r) => r[t.key]);
    if (added.length) out.push(`DELETE FROM ${t.name} WHERE ${t.key} IN (${added.map((v) => (typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`)).join(", ")})`);
  }
  return out;
}

/** Writes between two snapshots, as `<table>.insert|update|delete`. */
export function diffRows(tables: TableDef[], before: Record<string, Row[]>, after: Record<string, Row[]>): WriteOp[] {
  const out: WriteOp[] = [];
  for (const t of tables) {
    const was = new Map((before[t.name] ?? []).map((r) => [String(r[t.key]), r]));
    const now = new Map((after[t.name] ?? []).map((r) => [String(r[t.key]), r]));
    for (const [k, r] of now) {
      const old = was.get(k);
      if (!old) {
        const { [t.key]: _k, ...body } = r;
        out.push({ op: `${t.name}.insert`, body });
      } else {
        const set = Object.fromEntries(Object.entries(r).filter(([c, v]) => JSON.stringify(v) !== JSON.stringify(old[c])));
        if (Object.keys(set).length) out.push({ op: `${t.name}.update`, body: { where: { [t.key]: `eq.${k}` }, set } });
      }
    }
    for (const [k] of was) if (!now.has(k)) out.push({ op: `${t.name}.delete`, body: { where: { [t.key]: `eq.${k}` }, set: null } });
  }
  return out;
}

const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); s.on("error", rej); });

export type AppHandle = { target: ObserveTarget; pg: PrivatePostgres; web: WebHandle; /** The stand-in services, when the manifest has any (or the run is discovering). */ services?: Services; drainWritesNow(): WriteOp[]; close(): Promise<void> };

/** `discover`: calls to hosts the manifest has no stand-in for are recorded and answered with an empty success, so a run can list them. */
/** `noBrowser`: serving the app for a phone needs no recording browser (it costs memory), so none is started and `openAs` is unavailable. */
export async function bootFromManifest(m: Manifest, o: { discover?: boolean; noBrowser?: boolean } = {}): Promise<AppHandle> {
  const root = path.resolve(m.root);
  const pg = await startPostgres({ dir: `.work/pg-${m.name}`, database: m.database.name });
  for (const f of m.database.migrations) {
    const text = readFileSync(path.join(root, f), "utf8");
    for (const s of text.split("--> statement-breakpoint")) if (s.trim()) pg.sql(s);
  }
  const bcrypt = (() => { try { return createRequire(root + "/")("bcryptjs"); } catch { return null; } })();
  const seed = passwordHashPlaceholders(m.database.seed, (p) => { if (!bcrypt) throw new Error("the manifest asks for a bcrypt hash but the app has no bcryptjs"); return bcrypt.hashSync(p, 10); });
  const names = m.database.tables.map((t) => t.name);
  const snapshot = () => Object.fromEntries(m.database.tables.map((t) => [t.name, pg.rows(`SELECT ${t.columns?.join(", ") ?? "*"} FROM ${t.name} ORDER BY ${t.key}`)]));
  // Rows seeded with explicit ids leave a serial counter at 1, so the app's next insert would collide. Move each counter past the largest id.
  const fixSequences = () => { for (const t of m.database.tables) pg.sql(`SELECT CASE WHEN pg_get_serial_sequence('${t.name}', '${t.key}') IS NULL THEN NULL ELSE setval(pg_get_serial_sequence('${t.name}', '${t.key}'), (SELECT COALESCE(MAX(${t.key}), 0) + 1 FROM ${t.name}), false) END`); };
  const load = () => { pg.sql(`TRUNCATE ${names.join(", ")} RESTART IDENTITY CASCADE`); for (const s of seed) pg.sql(s); fixSequences(); };
  load();
  const port = await freePort();
  const services = m.services.length || o.discover ? await startServices(m.services, { discover: !!o.discover, vars: { baseUrl: `http://localhost:${port}` } }) : undefined;
  const web = await startWeb({ webRoot: m.root, backendUrl: "http://127.0.0.1:1", port, fixedNow: m.fixedNow, env: { ...fillEnv(m.env, { pgUrl: pg.url, baseUrl: `http://localhost:${port}` }), POSTGRES_URL: pg.url, BASE_URL: `http://localhost:${port}`, ...(services ? { CP_SERVICES: JSON.stringify(services.map()), ...(o.discover ? { CP_DISCOVER_URL: `127.0.0.1:${services.port}` } : {}) } : {}) } });
  const browser = o.noBrowser ? null : await chromium.launch();
  let last = snapshot();
  const drainNow = () => { const now = snapshot(); const w = diffRows(m.database.tables, last, now); last = now; return w; };
  const people = new Map(m.people.map((p) => [p.slug, p]));
  const target: ObserveTarget = {
    url: web.url,
    now: m.fixedNow,
    fixtures: { tables: Object.fromEntries(Object.entries(snapshot()).map(([k, v]) => [k, v])) },
    ...(m.quietMs ? { quietMs: m.quietMs } : {}),
    ...(m.region ? { region: (page) => page.locator(m.region!).first() } : {}),
    reset() { load(); last = snapshot(); services?.reset(); },
    async drainWrites() { return drainNow(); },
    async openAs(as) {
      const who = people.get(as);
      if (!who) throw new Error(`no person named ${as} in the manifest`);
      const beforeLogin = m.database.clearAfterLogin.length ? snapshot() : undefined;
      if (!browser) throw new Error("this app was started without a browser (noBrowser), so it cannot open a page");
      const ctx = await browser.newContext({ timezoneId: "Africa/Lagos" });
      const page = await ctx.newPage();
      await page.clock.setSystemTime(new Date(m.fixedNow));
      await page.goto(`${web.url}${m.login.path}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await page.getByLabel(m.login.emailLabel).fill(who.email);
      await page.getByLabel(m.login.passwordLabel).fill(who.password);
      await page.getByRole("button", { name: new RegExp(m.login.button, "i") }).click();
      await page.waitForURL((u) => u.pathname.startsWith(m.login.landsOn), { timeout: 120_000 });
      if (beforeLogin) for (const stmt of loginRowsToClear(m.database.tables, beforeLogin, snapshot(), m.database.clearAfterLogin)) pg.sql(stmt);
      last = snapshot();
      return { page, close: () => ctx.close() };
    },
  };
  return { target, pg, web, ...(services ? { services } : {}), drainWritesNow: drainNow, async close() { await browser?.close(); await web.stop(); await pg.stop(); await services?.stop(); } };
}
