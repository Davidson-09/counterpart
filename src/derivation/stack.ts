import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export type Stack = {
  supported: boolean; reason?: string;
  orm: "drizzle" | "prisma" | "none"; db: "postgres" | "supabase" | "other" | "unknown";
  auth: string[]; migrations: string[]; loginRoutes: string[]; envVars: string[];
};

const SKIP = new Set(["node_modules", ".next", ".git", "dist", "build", ".turbo", ".vercel", "coverage"]);
function walk(dir: string, visit: (file: string) => void, depth = 0) {
  if (depth > 8) return;
  let names: string[]; try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (SKIP.has(n)) continue;
    const f = path.join(dir, n); let st; try { st = statSync(f); } catch { continue; }
    if (st.isDirectory()) walk(f, visit, depth + 1); else visit(f);
  }
}
const rel = (root: string, f: string) => path.relative(root, f).split(path.sep).join("/");

/** The Next.js route a page file answers: app/(login)/sign-in/page.tsx is /sign-in. */
function routeOf(file: string): string | null {
  const m = /^(?:src\/)?app\/(.*)page\.(?:tsx|jsx|ts|js)$/.exec(file);
  if (!m) return null;
  const segs = m[1]!.split("/").filter(Boolean).filter((s) => !(s.startsWith("(") && s.endsWith(")")) && !s.startsWith("@"));
  return "/" + segs.join("/");
}

/** Reads the app's files (never runs it) to say whether a manifest can describe it, and what a drafter should know. */
export function detectStack(web: string): Stack {
  const out: Stack = { supported: false, orm: "none", db: "unknown", auth: [], migrations: [], loginRoutes: [], envVars: [] };
  let deps: string[] = [];
  try { const p = JSON.parse(readFileSync(path.join(web, "package.json"), "utf8")); deps = Object.keys({ ...p.dependencies, ...p.devDependencies }); } catch { out.reason = "There is no package.json here, so this does not look like a web app."; return out; }
  const has = (...n: string[]) => n.some((x) => deps.includes(x));
  out.orm = has("drizzle-orm") ? "drizzle" : has("@prisma/client", "prisma") ? "prisma" : "none";
  out.db = has("@supabase/supabase-js") ? "supabase" : has("mongoose", "mongodb", "mysql2", "mysql", "better-sqlite3", "sqlite3") ? "other" : has("drizzle-orm", "@prisma/client", "prisma", "pg", "postgres", "kysely", "@vercel/postgres") ? "postgres" : "unknown";
  out.auth = deps.filter((d) => /^(next-auth|better-auth|@clerk\/nextjs|lucia|jose|@auth\/core|iron-session|passport)$/.test(d));

  const envs = new Set<string>(); const logins = new Set<string>(); const sql: string[] = [];
  for (const f of [".env.example", ".env.sample", ".env.template"]) {
    try { for (const l of readFileSync(path.join(web, f), "utf8").split("\n")) { const m = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(l); if (m) envs.add(m[1]!); } break; } catch { /* next */ }
  }
  walk(web, (file) => {
    const r = rel(web, file);
    if (/\.sql$/.test(r) && /(^|\/)(migrations?|drizzle)\//.test(r)) sql.push(r);
    if (!/\.(tsx?|jsx?)$/.test(r)) return;
    let st; try { st = statSync(file); } catch { return; }
    if (st.size > 400_000) return;
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) envs.add(m[1]!);
    const route = routeOf(r);
    if (route && /type=["']password["']/.test(text)) logins.add(route);
  });
  out.migrations = sql.sort(); out.loginRoutes = [...logins].sort(); out.envVars = [...envs];

  if (out.db === "supabase") out.reason = "This app talks to Supabase, which the factory cannot start by itself. A manifest describes an app on its own Postgres database, so it cannot describe this one yet.";
  else if (out.db === "other") out.reason = "This app uses a database other than Postgres (for example MongoDB, MySQL or SQLite). A manifest only describes Postgres apps for now.";
  else if (out.db === "unknown") out.reason = "No database library was found in this app, so there is nothing to build a database for.";
  else if (!out.migrations.length) out.reason = `The app uses ${out.orm === "none" ? "Postgres" : out.orm} but no migration files (.sql) were found. Create them first (for example with the ORM's migrate command), then try again.`;
  else if (!out.loginRoutes.length) out.reason = "No sign-in form with a password box was found in the app's pages, so the factory could not tell how a person signs in.";
  else out.supported = true;
  void existsSync;
  return out;
}
