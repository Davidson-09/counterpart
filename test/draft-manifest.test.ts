import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { draftManifest, type DraftDeps } from "../src/derivation/draft-manifest";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "dm-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function drizzleApp() {
  const d = tmp();
  const f = (rel: string, t: string) => { mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); writeFileSync(path.join(d, rel), t); };
  f("package.json", JSON.stringify({ dependencies: { next: "15", "drizzle-orm": "1", postgres: "3" } }));
  f("lib/db/migrations/0000_init.sql", "CREATE TABLE users (id serial primary key, email text, password_hash text);");
  f("app/(login)/sign-in/page.tsx", '<input type="password" />'); f("app/page.tsx", "x");
  f(".env", "AUTH_SECRET=real-secret-do-not-leak"); f(".env.example", "POSTGRES_URL=\nAUTH_SECRET=\n");
  f("node_modules/big/index.js", "x"); f(".next/cache.js", "x");
  return d;
}
const good = (web: string) => ({
  name: "shop", root: "ignored-the-factory-sets-this", fixedNow: "2027-06-15T10:00:00.000Z", env: { AUTH_SECRET: "local" },
  database: { name: "shop", migrations: ["lib/db/migrations/0000_init.sql"], seed: ["INSERT INTO users (email, password_hash) VALUES ('ada@x.io', '{{bcrypt:pw}}')"], tables: [{ name: "users", key: "id" }] },
  login: { path: "/sign-in", emailLabel: "Email", passwordLabel: "Password", button: "sign in", landsOn: "/dashboard" },
  people: [{ slug: "ada", email: "ada@x.io", password: "pw" }],
});
const pass: DraftDeps["check"] = async () => ({ ok: true, problems: [], fixable: true });

describe("drafting a manifest", () => {
  it("copies only readable source for the agent (no secrets, no packages), has it write manifest.json, checks it, and saves it as the project's manifest with the real folder as root", async () => {
    const home = tmp(), web = drizzleApp(); const prompts: string[] = [];
    const r = await draftManifest(home, web, {
      runAgent: async (prompt, cwd) => {
        prompts.push(prompt);
        expect(existsSync(path.join(cwd, "app", "lib/db/migrations/0000_init.sql"))).toBe(true);
        expect(existsSync(path.join(cwd, "app", ".env"))).toBe(false);
        expect(existsSync(path.join(cwd, "app", ".env.example"))).toBe(true);
        expect(existsSync(path.join(cwd, "app", "node_modules"))).toBe(false);
        expect(existsSync(path.join(cwd, "app", ".next"))).toBe(false);
        writeFileSync(path.join(cwd, "manifest.json"), JSON.stringify(good(web)));
        return { ok: true, message: "done" };
      },
      check: pass,
    });
    expect(r.status).toBe("verified");
    const saved = JSON.parse(readFileSync(path.join(home, "manifest.json"), "utf8"));
    expect(saved.root).toBe(web); expect(saved.people[0].slug).toBe("ada");
    expect(prompts[0]).toMatch(/\/sign-in/); expect(prompts[0]).toMatch(/0000_init\.sql/); expect(prompts[0]).toMatch(/POSTGRES_URL/);
    expect(prompts[0]).not.toMatch(/real-secret-do-not-leak/);
    expect(readFileSync(path.join(web, "package.json"), "utf8")).toContain("drizzle-orm");
  });
  it("when the check fails the problems go back to the agent, and a fixed draft is accepted", async () => {
    const home = tmp(), web = drizzleApp(); const prompts: string[] = []; let n = 0;
    const r = await draftManifest(home, web, {
      runAgent: async (p, cwd) => { prompts.push(p); writeFileSync(path.join(cwd, "manifest.json"), JSON.stringify(good(web))); return { ok: true, message: "" }; },
      check: async () => (++n === 1 ? { ok: false, fixable: true, problems: ["Signing in as ada failed: the password box was not found."] } : { ok: true, problems: [], fixable: true }),
    });
    expect(r).toMatchObject({ status: "verified", rounds: 2 });
    expect(prompts[1]).toMatch(/Signing in as ada failed/);
    expect(prompts[1]).toMatch(/fix/i);
  });
  it("gives up after the allowed rounds, keeps the draft beside (not as) the real manifest, and lists what was wrong", async () => {
    const home = tmp(), web = drizzleApp();
    const r = await draftManifest(home, web, {
      runAgent: async (_p, cwd) => { writeFileSync(path.join(cwd, "manifest.json"), JSON.stringify(good(web))); return { ok: true, message: "" }; },
      check: async () => ({ ok: false, fixable: true, problems: ["The app did not start."] }), maxRounds: 2,
    });
    expect(r).toMatchObject({ status: "unverified", rounds: 2, problems: ["The app did not start."] });
    expect(existsSync(path.join(home, "manifest.json"))).toBe(false);
    expect(existsSync(path.join(home, "manifest.draft.json"))).toBe(true);
  });
  it("a manifest the format does not accept is sent back with the exact complaint, before any app is started", async () => {
    const home = tmp(), web = drizzleApp(); const prompts: string[] = []; let checks = 0; let round = 0;
    const r = await draftManifest(home, web, {
      runAgent: async (p, cwd) => { prompts.push(p); round++; writeFileSync(path.join(cwd, "manifest.json"), round === 1 ? JSON.stringify({ name: "x" }) : "not json at all"); return { ok: true, message: "" }; },
      check: async () => { checks++; return { ok: true, problems: [], fixable: true }; }, maxRounds: 2,
    });
    expect(checks).toBe(0); expect(r.status).toBe("unverified");
    expect(prompts[1]).toMatch(/fixedNow|database|people/);
    expect((r as { problems: string[] }).problems[0]).toMatch(/not valid JSON/i);
  });
  it("an agent that writes nothing, or fails, is reported plainly", async () => {
    const web = drizzleApp();
    const none = await draftManifest(tmp(), web, { runAgent: async () => ({ ok: true, message: "" }), check: pass, maxRounds: 1 });
    expect(none).toMatchObject({ status: "unverified" }); expect((none as { problems: string[] }).problems[0]).toMatch(/did not write manifest\.json/);
    const bad = await draftManifest(tmp(), web, { runAgent: async () => ({ ok: false, message: "claude: command not found" }), check: pass });
    expect(bad).toEqual({ status: "failed", message: expect.stringMatching(/command not found/) });
  });
  it("an app a manifest cannot describe is refused before any agent runs", async () => {
    const d = tmp(); writeFileSync(path.join(d, "package.json"), JSON.stringify({ dependencies: { "@supabase/supabase-js": "2", next: "14" } }));
    let ran = false;
    const r = await draftManifest(tmp(), d, { runAgent: async () => { ran = true; return { ok: true, message: "" }; }, check: pass });
    expect(r.status).toBe("unsupported"); expect(ran).toBe(false); expect((r as { reason: string }).reason).toMatch(/Supabase/);
  });
  it("a check that cannot be fixed by the agent (packages not installed) ends the loop at once", async () => {
    const web = drizzleApp(); let rounds = 0;
    const r = await draftManifest(tmp(), web, {
      runAgent: async (_p, cwd) => { rounds++; writeFileSync(path.join(cwd, "manifest.json"), JSON.stringify(good(web))); return { ok: true, message: "" }; },
      check: async () => ({ ok: false, fixable: false, problems: ["The app's packages are not installed."] }),
    });
    expect(rounds).toBe(1); expect(r).toEqual({ status: "failed", message: "The app's packages are not installed." });
  });
  it("a stop request ends it without running the agent", async () => {
    const web = drizzleApp(); let ran = false;
    const r = await draftManifest(tmp(), web, { runAgent: async () => { ran = true; return { ok: true, message: "" }; }, check: pass, control: { stopped: true } });
    expect(r.status).toBe("stopped"); expect(ran).toBe(false);
  });
});

describe("drafting a manifest: outside services", () => {
  it("tells the agent how to write stand-in services and what the check will report, and hands the app's pages to the check", async () => {
    const home = tmp(), web = drizzleApp(); const prompts: string[] = []; const seen: (string[] | undefined)[] = [];
    await draftManifest(home, web, {
      routes: ["/", "/pricing"],
      runAgent: async (prompt, cwd) => { prompts.push(prompt); writeFileSync(path.join(cwd, "manifest.json"), JSON.stringify(good(web))); return { ok: true, message: "done" }; },
      check: async (_m, routes) => { seen.push(routes); return { ok: true, problems: [], fixable: true }; },
    });
    expect(seen[0]).toEqual(["/", "/pricing"]);
    expect(prompts[0]).toMatch(/"services"/);
    expect(prompts[0]).toMatch(/api\.stripe\.com/);
    expect(prompts[0]).toMatch(/only the fields the app reads/i);
    expect(prompts[0]).toMatch(/search the source for the services it calls/i);
  });
  it("a draft with a services entry is accepted and kept in the saved manifest", async () => {
    const home = tmp(), web = drizzleApp();
    const withSvc = { ...good(web), services: [{ name: "stripe", hosts: ["api.stripe.com"], responses: [{ match: "GET /v1/prices", body: { data: [] } }] }] };
    const r = await draftManifest(home, web, { runAgent: async (_p, cwd) => { writeFileSync(path.join(cwd, "manifest.json"), JSON.stringify(withSvc)); return { ok: true, message: "" }; }, check: pass });
    expect(r.status).toBe("verified");
    expect(JSON.parse(readFileSync(path.join(home, "manifest.json"), "utf8")).services[0].hosts).toEqual(["api.stripe.com"]);
  });
});

describe("the manifest brief for an AI tool that is working in the app's own repo", () => {
  it("gives the facts, the file to write and where, the services guidance and an example", async () => {
    const { manifestBrief } = await import("../src/derivation/draft-manifest");
    const web = drizzleApp(), home = tmp();
    const b = manifestBrief(web, { home });
    expect(b.supported).toBe(true);
    const t = (b as { text: string }).text;
    expect(t).toContain(path.join(home, "manifest.json"));
    expect(t).toMatch(/"root".*\n?.*absolute|root.*is replaced|set "root" to/i);
    expect(t).toContain(web);
    expect(t).toMatch(/0000_init\.sql/); expect(t).toMatch(/\/sign-in/); expect(t).toMatch(/POSTGRES_URL/);
    expect(t).toMatch(/"services"/); expect(t).toMatch(/api\.stripe\.com/); expect(t).toMatch(/check-manifest/);
    expect(t).not.toMatch(/real-secret-do-not-leak/);
  });
  it("says plainly why an app that a manifest cannot describe gets none", async () => {
    const { manifestBrief } = await import("../src/derivation/draft-manifest");
    const web = tmp(); writeFileSync(path.join(web, "package.json"), JSON.stringify({ dependencies: { next: "15", "@supabase/supabase-js": "2" } })); mkdirSync(path.join(web, "app"));
    const b = manifestBrief(web, { home: tmp() });
    expect(b).toMatchObject({ supported: false }); expect((b as { reason: string }).reason).toMatch(/Supabase/);
  });
});
