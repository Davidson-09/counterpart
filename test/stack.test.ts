import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectStack } from "../src/derivation/stack";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "stk-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function app(files: Record<string, string>, deps: Record<string, string> = {}) {
  const d = tmp(); files["package.json"] = JSON.stringify({ name: "x", dependencies: deps });
  for (const [f, t] of Object.entries(files)) { const p = path.join(d, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, t); }
  return d;
}

describe("stack detection: can a manifest describe this app?", () => {
  it("Drizzle on Postgres with migration files and a password form is supported, with the facts the drafter needs", () => {
    const d = app({
      "lib/db/migrations/0001_b.sql": "CREATE TABLE b();", "lib/db/migrations/0000_a.sql": "CREATE TABLE a();",
      "app/(login)/sign-in/page.tsx": '<input type="password" name="password" />',
      ".env.example": "POSTGRES_URL=x\nAUTH_SECRET=y\n", "lib/x.ts": "const k = process.env.STRIPE_SECRET_KEY;",
    }, { "drizzle-orm": "1", postgres: "3", jose: "1", next: "15" });
    const s = detectStack(d);
    expect(s.supported).toBe(true);
    expect(s).toMatchObject({ orm: "drizzle", db: "postgres", migrations: ["lib/db/migrations/0000_a.sql", "lib/db/migrations/0001_b.sql"], loginRoutes: ["/sign-in"] });
    expect(s.envVars).toEqual(expect.arrayContaining(["POSTGRES_URL", "AUTH_SECRET", "STRIPE_SECRET_KEY"]));
  });
  it("Prisma migrations are found in their folders", () => {
    const d = app({ "prisma/migrations/20240101_init/migration.sql": "CREATE TABLE t();", "app/login/page.tsx": "<input type='password'/>" }, { "@prisma/client": "5", next: "14" });
    expect(detectStack(d)).toMatchObject({ supported: true, orm: "prisma", migrations: ["prisma/migrations/20240101_init/migration.sql"], loginRoutes: ["/login"] });
  });
  it("an app that talks to Supabase is not supported yet, and says why in plain words", () => {
    const d = app({ "app/login/page.tsx": '<input type="password"/>', "supabase/migrations/0001.sql": "x" }, { "@supabase/supabase-js": "2", next: "14" });
    const s = detectStack(d);
    expect(s.supported).toBe(false); expect(s.reason).toMatch(/Supabase/);
  });
  it("other databases, a missing migration folder, and a missing sign-in form each give their own reason", () => {
    expect(detectStack(app({ "app/login/page.tsx": '<input type="password"/>' }, { mongoose: "8", next: "14" })).reason).toMatch(/mongo/i);
    expect(detectStack(app({ "app/login/page.tsx": '<input type="password"/>' }, { "drizzle-orm": "1", next: "14" })).reason).toMatch(/migration/i);
    expect(detectStack(app({ "lib/db/migrations/0.sql": "x" }, { "drizzle-orm": "1", next: "14" })).reason).toMatch(/sign-in form|password/i);
    expect(detectStack(app({}, { next: "14" })).reason).toMatch(/database/i);
  });
  it("does not read node_modules or build folders, and a missing package.json is handled", () => {
    const d = app({ "node_modules/x/page.tsx": '<input type="password"/>', ".next/y.tsx": '<input type="password"/>' }, { next: "14" });
    expect(detectStack(d).loginRoutes).toEqual([]);
    expect(detectStack(tmp()).supported).toBe(false);
  });
});
