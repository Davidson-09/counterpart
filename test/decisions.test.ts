import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyDecisions, readDecisions } from "../src/derivation/decisions";
import { readProposals } from "../src/derivation/approve";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "dc-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const now = new Date("2026-12-23T12:00:00.000Z");

function slice(home: string, name: string, ids: string[]) {
  const d = path.join(home, "slices", name); mkdirSync(path.join(d, "specs-proposed"), { recursive: true });
  for (const id of ids) writeFileSync(path.join(d, "specs-proposed", `${id}.spec.json`), JSON.stringify({
    version: 1, id, given: { as: "ada" }, when: [{ do: { kind: "open", route: "/x" } }],
    then: { version: 1, id, steps: [{ action: "open /x", navigation: "stay", requests: [], semantic: [{ role: "heading", name: "Hello" }] }] } }));
}

describe("deciding what gets built, one spec at a time", () => {
  it("build approves under the name, skip keeps it out, change leaves it waiting with the comment for the agent", () => {
    const home = tmp(); slice(home, "dash", ["d.a", "d.b", "d.c"]);
    const r = applyDecisions({ home, by: "Ada Lovelace", now, decisions: [
      { slice: "dash", id: "d.a", decision: "build" },
      { slice: "dash", id: "d.b", decision: "skip", comment: "admin only, not for the phone" },
      { slice: "dash", id: "d.c", decision: "change", comment: "also check the empty state" },
    ] });
    expect(r).toMatchObject({ built: ["dash/d.a"], skipped: ["dash/d.b"], changes: [{ slice: "dash", id: "d.c", comment: "also check the empty state" }], problems: [] });
    expect(readdirSync(path.join(home, "slices/dash/specs"))).toEqual(["d.a.spec.json"]);
    const log = readFileSync(path.join(home, "slices/dash/decisions.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log.map((l) => [l.id, l.decision, l.by, l.at])).toEqual([["d.a", "build", "Ada Lovelace", now.toISOString()], ["d.b", "skip", "Ada Lovelace", now.toISOString()], ["d.c", "change", "Ada Lovelace", now.toISOString()]]);
  });

  it("a comment on a build decision is kept too, so the agent sees it", () => {
    const home = tmp(); slice(home, "s", ["a"]);
    const r = applyDecisions({ home, by: "Ada Lovelace", now, decisions: [{ slice: "s", id: "a", decision: "build", comment: "watch the date format on the phone" }] });
    expect(r.notes).toEqual([{ slice: "s", id: "a", comment: "watch the date format on the phone" }]);
  });

  it("refuses everything without a real name, and does not touch any file", () => {
    const home = tmp(); slice(home, "s", ["a"]);
    expect(() => applyDecisions({ home, by: "  ", now, decisions: [{ slice: "s", id: "a", decision: "build" }] })).toThrow(/name/i);
    expect(existsSync(path.join(home, "slices/s/specs"))).toBe(false);
    expect(existsSync(path.join(home, "slices/s/decisions.log"))).toBe(false);
  });

  it("a change request must say what to change", () => {
    const home = tmp(); slice(home, "s", ["a"]);
    const r = applyDecisions({ home, by: "Ada Lovelace", now, decisions: [{ slice: "s", id: "a", decision: "change" }] });
    expect(r.problems).toEqual([{ slice: "s", id: "a", reason: "a change needs a comment saying what to change" }]);
    expect(r.changes).toEqual([]);
  });

  it("names a spec that does not exist instead of ignoring it", () => {
    const home = tmp(); slice(home, "s", ["a"]);
    const r = applyDecisions({ home, by: "Ada Lovelace", now, decisions: [{ slice: "s", id: "nope", decision: "build" }, { slice: "ghost", id: "a", decision: "skip" }] });
    expect(r.problems.map((p) => p.reason)).toEqual(["no proposed spec with that id", "no such slice"]);
    expect(r.built).toEqual([]);
  });

  it("an unknown decision word is a problem, not a silent skip", () => {
    const home = tmp(); slice(home, "s", ["a"]);
    const r = applyDecisions({ home, by: "Ada Lovelace", now, decisions: [{ slice: "s", id: "a", decision: "maybe" as never }] });
    expect(r.problems[0]!.reason).toMatch(/build, skip or change/);
  });

  it("the latest decision wins when someone changes their mind, and readProposals shows it", () => {
    const home = tmp(); slice(home, "s", ["a", "b"]);
    applyDecisions({ home, by: "Ada Lovelace", now, decisions: [{ slice: "s", id: "a", decision: "skip", comment: "no" }, { slice: "s", id: "b", decision: "change", comment: "more" }] });
    applyDecisions({ home, by: "Ada Lovelace", now: new Date("2026-12-23T13:00:00.000Z"), decisions: [{ slice: "s", id: "a", decision: "build" }] });
    expect(readDecisions(home, "s")).toEqual({ a: expect.objectContaining({ decision: "build" }), b: expect.objectContaining({ decision: "change", comment: "more" }) });
    const specs = readProposals(home)[0]!.specs;
    expect(specs.find((s) => s.id === "a")).toMatchObject({ approved: true, decision: "build" });
    expect(specs.find((s) => s.id === "b")).toMatchObject({ approved: false, decision: "change", comment: "more" });
  });

  it("readProposals now describes each step in plain words", () => {
    const home = tmp(); slice(home, "s", ["a"]);
    const s = readProposals(home)[0]!.specs[0]!;
    expect(s.as).toBe("ada");
    expect(s.outline).toEqual([{ action: "open /x", goesTo: undefined, requests: 0, shows: ["Hello"] }]);
  });
});

import { parseDecisionInput } from "../src/derivation/decisions";
describe("reading the answers the review page sends", () => {
  it("accepts the page's JSON", () => {
    const r = parseDecisionInput(JSON.stringify({ by: "Ada Lovelace", decisions: [{ slice: "s", id: "a", decision: "build" }], general: "thanks" }));
    expect(r).toEqual({ by: "Ada Lovelace", decisions: [{ slice: "s", id: "a", decision: "build" }], general: "thanks" });
  });
  it("finds the JSON when the agent pasted text around it or wrapped it in a code fence", () => {
    const body = JSON.stringify({ by: "Ada Lovelace", decisions: [{ slice: "s", id: "a", decision: "skip", comment: "no" }] });
    expect(parseDecisionInput("Here you go:\n```json\n" + body + "\n```\nthanks").decisions).toHaveLength(1);
  });
  it("says plainly what is wrong", () => {
    expect(() => parseDecisionInput("not json")).toThrow(/JSON/);
    expect(() => parseDecisionInput(JSON.stringify({ decisions: [] }))).toThrow(/name/i);
    expect(() => parseDecisionInput(JSON.stringify({ by: "Ada Lovelace" }))).toThrow(/decisions/);
    expect(() => parseDecisionInput(JSON.stringify({ by: "Ada Lovelace", decisions: [{ slice: "s" }] }))).toThrow(/slice, id and decision/);
  });
});
