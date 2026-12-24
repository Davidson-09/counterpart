import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { approveProposal, listProposals, rejectProposal } from "../src/sync/propose";
import { loadSpecs } from "../src/slice";

const made: string[] = [];
const spec = (id: string, button: string) => ({
  version: 1, id, given: { fixture: "f", now: "2026-06-15T10:00:00Z", as: "tok" },
  when: [{ do: { kind: "open", route: "/items" } }],
  then: { version: 1, id, steps: [{ action: "open /items", navigation: "/items", requests: [], semantic: [{ role: "button", name: button }] }] },
  dynamic: [],
});
function setup(current: Record<string, string>, proposed: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "prop-"));
  made.push(root);
  const cur = path.join(root, "specs");
  const prop = path.join(root, "specs-proposed");
  mkdirSync(cur);
  mkdirSync(prop);
  for (const [id, b] of Object.entries(current)) writeFileSync(path.join(cur, `${id}.spec.json`), JSON.stringify(spec(id, b)));
  for (const [id, b] of Object.entries(proposed)) writeFileSync(path.join(prop, `${id}.spec.json`), JSON.stringify(spec(id, b)));
  return { cur, prop, log: path.join(root, "approvals.jsonl") };
}
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("proposed specs", () => {
  it("are never read by the gates until approved", () => {
    const { cur } = setup({ a: "Save" }, { a: "Store", b: "New" });
    expect(loadSpecs(cur).map((s) => s.id)).toEqual(["a"]);
    expect(loadSpecs(cur)[0]!.then.steps[0]!.semantic[0]!.name).toBe("Save");
  });

  it("are listed as new, changed or identical, with what changed", () => {
    const { cur, prop } = setup({ a: "Save", c: "Same" }, { a: "Store", b: "New", c: "Same" });
    const l = listProposals(cur, prop);
    expect(l.map((p) => [p.id, p.status])).toEqual([["a", "changed"], ["b", "new"], ["c", "identical"]]);
    expect(l[0]!.change).toMatchObject({ nodesAdded: ['button "Store"'], nodesRemoved: ['button "Save"'] });
  });

  it("need a named person to approve; an empty name is refused and nothing moves", () => {
    const { cur, prop, log } = setup({ a: "Save" }, { a: "Store" });
    expect(() => approveProposal(cur, prop, "a", "  ", log)).toThrow(/who is approving/i);
    expect(JSON.parse(readFileSync(path.join(cur, "a.spec.json"), "utf8")).then.steps[0].semantic[0].name).toBe("Save");
    expect(existsSync(path.join(prop, "a.spec.json"))).toBe(true);
    expect(existsSync(log)).toBe(false);
  });

  it("move into the gates when approved, and the approval is logged with who and what changed", () => {
    const { cur, prop, log } = setup({ a: "Save" }, { a: "Store" });
    approveProposal(cur, prop, "a", "Ada", log, new Date("2026-12-22T09:00:00Z"));
    expect(loadSpecs(cur)[0]!.then.steps[0]!.semantic[0]!.name).toBe("Store");
    expect(existsSync(path.join(prop, "a.spec.json"))).toBe(false);
    const entry = JSON.parse(readFileSync(log, "utf8").trim());
    expect(entry).toMatchObject({ spec: "a", approvedBy: "Ada", at: "2026-12-22T09:00:00.000Z", status: "changed" });
    expect(entry.change.nodesAdded).toEqual(['button "Store"']);
  });

  it("can be rejected, which leaves the current spec alone", () => {
    const { cur, prop } = setup({ a: "Save" }, { a: "Store" });
    rejectProposal(prop, "a");
    expect(existsSync(path.join(prop, "a.spec.json"))).toBe(false);
    expect(loadSpecs(cur)[0]!.then.steps[0]!.semantic[0]!.name).toBe("Save");
  });
});
