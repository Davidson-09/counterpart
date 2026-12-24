import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { approveSlice } from "../src/derivation/approve";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ap-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function slice(home: string, name: string, ids: string[]) {
  const d = path.join(home, "slices", name); mkdirSync(path.join(d, "specs-proposed"), { recursive: true });
  writeFileSync(path.join(d, "journeys-proposed.json"), JSON.stringify(ids.map((id) => ({ id, as: "ada", steps: [] }))));
  for (const id of ids) writeFileSync(path.join(d, "specs-proposed", `${id}.spec.json`), JSON.stringify({ version: 1, id, standIns: id.startsWith("p") ? ["stripe"] : undefined }));
}
const now = new Date("2026-12-22T18:00:00.000Z");

describe("approving a slice's proposed specs by name", () => {
  it("copies each approved spec to specs/, records who approved which journey and when, and keeps the proposals", () => {
    const home = tmp(); slice(home, "pricing", ["p.open.1", "p.reveal.1"]);
    const r = approveSlice({ home, slice: "pricing", by: "Ada Lovelace", now });
    expect(r).toEqual({ approved: ["p.open.1", "p.reveal.1"], skipped: [] });
    expect(readdirSync(path.join(home, "slices/pricing/specs")).sort()).toEqual(["p.open.1.spec.json", "p.reveal.1.spec.json"]);
    expect(existsSync(path.join(home, "slices/pricing/specs-proposed/p.open.1.spec.json"))).toBe(true);
    const j = JSON.parse(readFileSync(path.join(home, "slices/pricing/journeys.json"), "utf8"));
    expect(j.map((x: { id: string; approvedBy: string; approvedAt: string }) => [x.id, x.approvedBy, x.approvedAt])).toEqual([["p.open.1", "Ada Lovelace", now.toISOString()], ["p.reveal.1", "Ada Lovelace", now.toISOString()]]);
    const log = readFileSync(path.join(home, "slices/pricing/approvals.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log[0]).toMatchObject({ spec: "p.open.1", approvedBy: "Ada Lovelace", at: now.toISOString(), standIns: ["stripe"] });
  });
  it("approves only the ids asked for, and says which asked-for ids have no proposed spec", () => {
    const home = tmp(); slice(home, "dash", ["d.a", "d.b"]);
    const r = approveSlice({ home, slice: "dash", by: "Ada Lovelace", ids: ["d.b", "d.zzz"], now });
    expect(r).toEqual({ approved: ["d.b"], skipped: [{ id: "d.zzz", reason: "no proposed spec with that id" }] });
    expect(readdirSync(path.join(home, "slices/dash/specs"))).toEqual(["d.b.spec.json"]);
  });
  it("approving again adds nothing twice", () => {
    const home = tmp(); slice(home, "home", ["h.1"]);
    approveSlice({ home, slice: "home", by: "Ada Lovelace", now }); const again = approveSlice({ home, slice: "home", by: "Ada Lovelace", now });
    expect(again.approved).toEqual([]);
    expect(JSON.parse(readFileSync(path.join(home, "slices/home/journeys.json"), "utf8"))).toHaveLength(1);
    expect(readFileSync(path.join(home, "slices/home/approvals.log"), "utf8").trim().split("\n")).toHaveLength(1);
  });
  it("needs a real name, and a slice that has proposals", () => {
    const home = tmp(); slice(home, "x", ["x.1"]);
    expect(() => approveSlice({ home, slice: "x", by: "  ", now })).toThrow(/name/i);
    expect(() => approveSlice({ home, slice: "nope", by: "A B", now })).toThrow(/no proposed specs/i);
    expect(() => approveSlice({ home, slice: "../x", by: "A B", now })).toThrow(/slice name/i);
  });
});

describe("listing what waits for approval", () => {
  it("lists each slice's proposed specs with what they check, the made-up services they used, and whether and by whom they were approved", async () => {
    const { readProposals } = await import("../src/derivation/approve");
    const home = tmp(); slice(home, "pricing", ["p.open.1", "q.open.1"]);
    const spec = { version: 1, id: "p.open.1", standIns: ["stripe"], when: [{ do: { kind: "open", route: "/pricing" } }, { do: { kind: "tap", role: "button", name: "Get Started" } }],
      then: { steps: [{ action: "open /pricing", semantic: [{ role: "heading", name: "Base" }, { role: "paragraph", name: "$8 per user / month" }, { role: "heading", name: "Plus" }, { role: "list", children: [{ role: "heading", name: "Nested" }] }] }] } };
    writeFileSync(path.join(home, "slices/pricing/specs-proposed/p.open.1.spec.json"), JSON.stringify(spec));
    approveSlice({ home, slice: "pricing", by: "Ada Lovelace", ids: ["q.open.1"], now });
    const r = readProposals(home);
    expect(r.map((s) => s.slice)).toEqual(["pricing"]);
    const [p, q] = r[0]!.specs;
    expect(p).toMatchObject({ id: "p.open.1", opens: "/pricing", steps: 2, standIns: ["stripe"], approved: false });
    expect(p!.shows).toEqual(["Base", "$8 per user / month", "Plus", "Nested"]);
    expect(q).toMatchObject({ id: "q.open.1", approved: true, approvedBy: "Ada Lovelace", approvedAt: now.toISOString() });
  });
  it("a slice with nothing proposed is left out, and a damaged file does not stop the list", async () => {
    const { readProposals } = await import("../src/derivation/approve");
    const home = tmp(); slice(home, "a", ["a.1"]); writeFileSync(path.join(home, "slices/a/specs-proposed/bad.spec.json"), "{{{");
    mkdirSync(path.join(home, "slices", "empty"), { recursive: true });
    const r = readProposals(home);
    expect(r.map((s) => s.slice)).toEqual(["a"]); expect(r[0]!.specs.map((x) => x.id)).toEqual(["a.1", "bad"]);
    expect(r[0]!.specs[1]).toMatchObject({ id: "bad", unreadable: true });
  });
});

describe("approving everything in a project at once", () => {
  it("approves every waiting spec in every slice under one name, and reports what went where; already approved ones are left alone", async () => {
    const { approveAll } = await import("../src/derivation/approve");
    const home = tmp(); slice(home, "a", ["a.1", "a.2"]); slice(home, "b", ["b.1"]);
    approveSlice({ home, slice: "a", by: "Ada Lovelace", ids: ["a.1"], now });
    const r = approveAll({ home, by: "Ada Lovelace", now });
    expect(r).toEqual({ bySlice: { a: ["a.2"], b: ["b.1"] }, approved: 2 });
    expect(readdirSync(path.join(home, "slices/a/specs")).sort()).toEqual(["a.1.spec.json", "a.2.spec.json"]);
    expect(readFileSync(path.join(home, "slices/b/approvals.log"), "utf8")).toContain("Ada Lovelace");
    expect(approveAll({ home, by: "Ada Lovelace", now })).toEqual({ bySlice: {}, approved: 0 });
  });
  it("refuses a blank name before approving anything", async () => {
    const { approveAll } = await import("../src/derivation/approve");
    const home = tmp(); slice(home, "a", ["a.1"]);
    expect(() => approveAll({ home, by: " ", now })).toThrow(/name/i);
    expect(existsSync(path.join(home, "slices/a/specs"))).toBe(false);
  });
});

describe("flagging specs that recorded an error page", () => {
  it("marks a spec whose first screen is an error, so nobody approves a broken page by accident", async () => {
    const { readProposals } = await import("../src/derivation/approve");
    const home = tmp(); slice(home, "pricing", ["ok.1", "bad.1", "bad.2"]);
    const put = (id: string, semantic: unknown[]) => writeFileSync(path.join(home, "slices/pricing/specs-proposed", `${id}.spec.json`), JSON.stringify({ version: 1, id, when: [], then: { steps: [{ semantic }] } }));
    put("ok.1", [{ role: "heading", name: "Pricing" }]);
    put("bad.1", [{ role: "dialog", name: "Runtime Error", children: [{ role: "text", name: "Runtime Error Server" }] }]);
    put("bad.2", [{ role: "heading", name: "Application error: a server-side exception has occurred" }]);
    const specs = readProposals(home)[0]!.specs;
    expect(specs.find((s) => s.id === "ok.1")!.looksBroken).toBeUndefined();
    expect(specs.find((s) => s.id === "bad.1")!.looksBroken).toBe(true);
    expect(specs.find((s) => s.id === "bad.2")!.looksBroken).toBe(true);
  });
});

describe("a spec that was re-recorded after it was approved", () => {
  const rerecord = (home: string, id: string, shows: string) => writeFileSync(path.join(home, "slices/s/specs-proposed", `${id}.spec.json`), JSON.stringify({ version: 1, id, when: [{ do: { kind: "open", route: "/x" } }], then: { steps: [{ action: "open /x", navigation: "stay", semantic: [{ role: "heading", name: shows }] }] } }));
  const setup = () => { const home = tmp(); slice(home, "s", ["a", "b"]); rerecord(home, "a", "Old"); rerecord(home, "b", "Same"); approveSlice({ home, slice: "s", by: "Ada Lovelace", now }); return home; };

  it("stays approved while the new recording matches the approved copy", async () => {
    const home = setup(); const { readProposals } = await import("../src/derivation/approve");
    expect(readProposals(home)[0]!.specs.map((s) => [s.id, s.approved])).toEqual([["a", true], ["b", true]]);
  });
  it("goes back to waiting, naming who approved the older version, when the new recording differs", async () => {
    const home = setup(); rerecord(home, "a", "New");
    const { readProposals } = await import("../src/derivation/approve");
    const [a, b] = readProposals(home)[0]!.specs;
    expect(a).toMatchObject({ id: "a", approved: false, changedSince: { by: "Ada Lovelace", at: now.toISOString() } });
    expect(b).toMatchObject({ id: "b", approved: true });
  });
  it("approving again replaces the old approved copy and the old approval record, and leaves the unchanged ones alone", () => {
    const home = setup(); rerecord(home, "a", "New");
    const later = new Date("2026-12-23T21:00:00.000Z");
    const r = approveSlice({ home, slice: "s", by: "Ada Lovelace", now: later });
    expect(r.approved).toEqual(["a"]);
    expect(readFileSync(path.join(home, "slices/s/specs/a.spec.json"), "utf8")).toContain("New");
    const j = JSON.parse(readFileSync(path.join(home, "slices/s/journeys.json"), "utf8")) as { id: string; approvedBy: string }[];
    expect(j.map((x) => [x.id, x.approvedBy])).toEqual([["b", "Ada Lovelace"], ["a", "Ada Lovelace"]]);
    expect(readFileSync(path.join(home, "slices/s/approvals.log"), "utf8").trim().split("\n")).toHaveLength(3);
  });
});
