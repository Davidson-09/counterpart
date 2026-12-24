import { describe, it, expect, afterAll } from "vitest";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AUTO_APPROVER, approveSlice, autoApprove, readProposals } from "../src/derivation/approve";
import { derive, type DeriveDeps } from "../src/derivation/derive";
import { nextStep } from "../src/cli/skill";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "aa-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const now = new Date("2026-12-24T10:00:00.000Z");

const fine = (id: string, extra: object = {}) => ({ version: 1, id, given: { fixture: "f", now: "n", as: "ada" }, when: [], then: { version: 1, id, steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "heading", name: "Welcome" }] }] }, ...extra });
const crashed = (id: string) => fine(id, { then: { version: 1, id, steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "heading", name: "Application error: a client-side exception has occurred" }] }] } });
function slice(home: string, name: string, specs: Record<string, object>) {
  const d = path.join(home, "slices", name); mkdirSync(path.join(d, "specs-proposed"), { recursive: true });
  writeFileSync(path.join(d, "journeys-proposed.json"), JSON.stringify(Object.keys(specs).map((id) => ({ id, as: "ada", steps: [] }))));
  for (const [id, s] of Object.entries(specs)) writeFileSync(path.join(d, "specs-proposed", `${id}.spec.json`), JSON.stringify(s));
  return d;
}

describe("approve by default", () => {
  it("approves everything that waits, in every slice, under a plain automatic name, and says so in the log", () => {
    const home = tmp(); slice(home, "home", { "h.1": fine("h.1"), "h.2": fine("h.2") }); slice(home, "pricing", { "p.1": fine("p.1") });
    const r = autoApprove({ home, now });
    expect(r.approved).toBe(3);
    expect(r.bySlice).toEqual({ home: ["h.1", "h.2"], pricing: ["p.1"] });
    expect(readdirSync(path.join(home, "slices/home/specs")).sort()).toEqual(["h.1.spec.json", "h.2.spec.json"]);
    const j = JSON.parse(readFileSync(path.join(home, "slices/home/journeys.json"), "utf8"));
    expect(j.map((x: { approvedBy: string }) => x.approvedBy)).toEqual([AUTO_APPROVER, AUTO_APPROVER]);
    const log = readFileSync(path.join(home, "slices/pricing/approvals.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log[0]).toMatchObject({ spec: "p.1", approvedBy: AUTO_APPROVER, at: now.toISOString() });
    expect(AUTO_APPROVER).toMatch(/automatic/i);
  });
  it("holds back a recording of an error page: approving it would teach the phone to copy a failure", () => {
    const home = tmp(); slice(home, "home", { "h.ok": fine("h.ok"), "h.bad": crashed("h.bad") });
    const r = autoApprove({ home, now });
    expect(r.bySlice).toEqual({ home: ["h.ok"] });
    expect(r.heldBack).toEqual([{ slice: "home", id: "h.bad", reason: expect.stringMatching(/error page/i) }]);
    expect(existsSync(path.join(home, "slices/home/specs/h.bad.spec.json"))).toBe(false);
  });
  it("leaves alone a spec a person already decided about (skip, or change)", () => {
    const home = tmp(); const d = slice(home, "home", { "h.skip": fine("h.skip"), "h.change": fine("h.change"), "h.new": fine("h.new") });
    appendFileSync(path.join(d, "decisions.log"), JSON.stringify({ id: "h.skip", decision: "skip", by: "Ada Lovelace", at: "x" }) + "\n" + JSON.stringify({ id: "h.change", decision: "change", comment: "no", by: "Ada Lovelace", at: "x" }) + "\n");
    const r = autoApprove({ home, now });
    expect(r.bySlice).toEqual({ home: ["h.new"] });
    expect(r.heldBack.map((h) => h.id).sort()).toEqual(["h.change", "h.skip"]);
  });
  it("does nothing twice, and keeps a person's earlier approval as it was", () => {
    const home = tmp(); slice(home, "home", { "h.1": fine("h.1"), "h.2": fine("h.2") });
    approveSlice({ home, slice: "home", by: "Ada Lovelace", ids: ["h.1"], now });
    expect(autoApprove({ home, now }).bySlice).toEqual({ home: ["h.2"] });
    expect(autoApprove({ home, now }).approved).toBe(0);
    const j = JSON.parse(readFileSync(path.join(home, "slices/home/journeys.json"), "utf8"));
    expect(j.find((x: { id: string }) => x.id === "h.1").approvedBy).toBe("Ada Lovelace");
  });
  it("approves a spec again when it was recorded differently since", () => {
    const home = tmp(); const d = slice(home, "home", { "h.1": fine("h.1") });
    autoApprove({ home, now });
    writeFileSync(path.join(d, "specs-proposed/h.1.spec.json"), JSON.stringify(fine("h.1", { then: { version: 1, id: "h.1", steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "heading", name: "Changed" }] }] } })));
    expect(readProposals(home)[0]!.specs[0]!.changedSince).toBeTruthy();
    expect(autoApprove({ home, now }).bySlice).toEqual({ home: ["h.1"] });
    expect(JSON.parse(readFileSync(path.join(d, "specs/h.1.spec.json"), "utf8")).then.steps[0].semantic[0].name).toBe("Changed");
  });
  it("still refuses an approval by name that is not a name: the automatic name is only for approving by default", () => {
    const home = tmp(); slice(home, "home", { "h.1": fine("h.1") });
    expect(() => approveSlice({ home, slice: "home", by: AUTO_APPROVER.slice(0, 2), now })).toThrow(/name of a real person/);
  });
});

describe("derive approves by default", () => {
  const web = () => { const d = tmp(); mkdirSync(path.join(d, "app"), { recursive: true }); writeFileSync(path.join(d, "app/page.tsx"), "export default function P() { return <main>x</main>; }\n"); writeFileSync(path.join(d, "package.json"), JSON.stringify({ dependencies: { next: "15", pg: "8" } })); return d; };
  const manifest = (root: string) => ({ name: "tiny", root, fixedNow: "2026-06-15T10:00:00.000Z", env: {}, database: { name: "app", migrations: [], seed: [], tables: [{ name: "t", key: "id" }] }, login: { path: "/sign-in", emailLabel: "Email", passwordLabel: "Password", button: "Sign in", landsOn: "/dashboard" }, people: [{ slug: "ada", email: "a@x.com", password: "pw" }] });
  const deps = (over: Partial<DeriveDeps> = {}): DeriveDeps => ({
    needsInstall: false,
    boot: async () => ({ target: {} as never, close: async () => {} }),
    explore: async (_t, o) => ({ proposals: [{ journey: { id: "home-open", as: o.as, steps: [] }, kind: "open", why: "w", mutating: false }], dropped: [] }),
    record: async (_t, j) => fine(j.id) as never,
    ...over,
  });
  const run = async (over: Partial<DeriveDeps> = {}) => { const home = tmp(), w = web(); writeFileSync(path.join(home, "manifest.json"), JSON.stringify(manifest(w))); const s = await derive(home, w, deps(over)); return { home, s, w }; };

  it("approves what it recorded, and the record step says so", async () => {
    const { home, s } = await run();
    expect(s.status).toBe("done");
    expect(existsSync(path.join(home, "slices/home/specs/home-open.spec.json"))).toBe(true);
    expect(s.steps.find((x) => x.id === "record")!.detail).toMatch(/approved automatically/i);
    expect(s.log.some((l) => /approved automatically/i.test(l.text))).toBe(true);
  });
  it("holds everything for a person when asked to (holdForApproval)", async () => {
    const { home, s } = await run({ holdForApproval: true });
    expect(existsSync(path.join(home, "slices/home/specs"))).toBe(false);
    expect(s.steps.find((x) => x.id === "record")!.detail).toMatch(/named person approves/i);
  });
  it("tells the next step plainly: nothing to approve, go and build", async () => {
    const { home, s, w } = await run();
    const next = nextStep(s, { web: w, home });
    expect(next).toMatch(/approved automatically/i);
    expect(next).toMatch(/counterpart-build|build/i);
    expect(next).not.toMatch(/never approve for them/i);
  });
  it("names the held-back error pages in the next step", async () => {
    const { home, s, w } = await run({ record: async (_t, j) => crashed(j.id) as never });
    expect(existsSync(path.join(home, "slices/home/specs"))).toBe(false);
    expect(nextStep(s, { web: w, home })).toMatch(/error page/i);
  });
});
