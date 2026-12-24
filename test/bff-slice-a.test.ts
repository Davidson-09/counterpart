import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, readdirSync } from "node:fs";
import path from "node:path";
import { installRoutes } from "../src/gen/bff-install";
import { runGates, type GateReport } from "../src/gates/run";
import { loadSlice, loadSpecs } from "../src/slice";
import type { ContractStub } from "../src/stub/contract-stub";
import { bootReference, type Reference } from "../src/web/harness";

const have = existsSync(".work/web-ref/package.json");
const slice = loadSlice("slice-a");
const allSpecs = () => loadSpecs(slice.specsDir);
const rigDir = path.resolve(".work/bff-slice-a");
let ref: Reference;
let report: GateReport;

/** The generated routes, running in the web app, seen the way the gates see a contract stub. */
const throughRoutes = (r: Reference): ContractStub => ({
  url: `${r.web.url}/api`,
  get writes() {
    return r.stub.writes.map((w) => ({ op: `${w.table}.${w.kind}`, body: w.kind === "update" || w.kind === "delete" ? { where: w.filter, set: w.body } : w.body }));
  },
  get unhandled() {
    return r.stub.unhandled;
  },
  reset: () => r.stub.reset(),
  stop: async () => {},
});

const call = (token: string, p: string, init: RequestInit = {}) =>
  fetch(`${ref.web.url}/api/mobile/v1${p}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, redirect: "manual" });

beforeAll(async () => {
  if (!have) return;
  installRoutes("slice-a", slice.contract);
  ref = await bootReference({ fixturePath: slice.fixtures });
  rmSync(rigDir, { recursive: true, force: true });
  mkdirSync(rigDir, { recursive: true });
  const overlays = readdirSync(slice.checkpointsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(slice.checkpointsDir, d.name));
  report = await runGates({ rigDir, overlays, contractPath: slice.contract, tokensCssPath: slice.tokensCss!, specs: allSpecs(), stub: throughRoutes(ref), knownFailures: [] });
}, 900_000);
afterAll(async () => {
  await ref?.close();
  rmSync(rigDir, { recursive: true, force: true });
});

describe.skipIf(!have)("Slice A and the appraisal form through generated routes in the web app", () => {
  it("turns every spec green without the hand-written contract stub", () => {
    expect(report.typecheck).toEqual([]);
    expect(report.specs.length).toBe(allSpecs().length);
    expect(report.specs.length).toBeGreaterThan(15);
    expect(report.specs.filter((s) => !s.green).map((s) => `${s.id}: ${s.diffs.slice(0, 3).map((d) => d.message).join(" | ")}`)).toEqual([]);
  });

  it("answers no one without a valid token", async () => {
    expect((await call("nobody", "/appraisals")).status).toBe(401);
    expect((await call("nobody", "/me")).status).toBe(401);
  });

  it("does not show, save over or submit someone else's appraisal", async () => {
    ref.stub.reset();
    const other = JSON.stringify({ id: 2, appraisalPeriod: "x", results: { self_appraisal: [{ weight: "5", score: 1 }] } });
    expect((await call("tok-employee", "/appraisals/999")).status).toBe(404);
    expect((await call("tok-supervisor", "/appraisals/1")).status).toBe(200); // may read it, not change it
    expect((await call("tok-supervisor", "/appraisals", { method: "POST", body: other.replace('"id":2', '"id":1') })).status).toBe(404);
    expect((await call("tok-supervisor", "/appraisals/1/submit", { method: "POST" })).status).toBe(404);
    expect(ref.stub.writes).toEqual([]);
  });

  it("lets the supervisor and HR read an appraisal with the supervisor's name, and refuses a colleague with a 403", async () => {
    for (const token of ["tok-supervisor", "tok-hr", "tok-employee"]) {
      const r = await call(token, "/appraisals/2");
      expect(r.status, token).toBe(200);
      expect(await r.json(), token).toMatchObject({ id: 2, supervisor_name: "Sam Okafor", can_review: false });
    }
    expect((await call("tok-colleague", "/appraisals/2")).status).toBe(403);
    expect((await call("tok-colleague", "/appraisals/999")).status).toBe(404);
  });

  it("refuses to save over or submit an appraisal that is no longer a draft", async () => {
    ref.stub.reset();
    const body = JSON.stringify({ id: 1, appraisalPeriod: "x", results: { self_appraisal: [{ weight: "5", score: 1 }] } });
    expect((await call("tok-employee", "/appraisals", { method: "POST", body })).status).toBe(409);
    expect((await call("tok-employee", "/appraisals/1/submit", { method: "POST" })).status).toBe(409);
    expect(ref.stub.writes).toEqual([]);
  });

  it("ignores an identity sent in the body", async () => {
    ref.stub.reset();
    const results = { self_appraisal: [{ sn: "1", category: "Team Spirit", weight: "5", score: 1 }] };
    await call("tok-employee", "/appraisals", { method: "POST", body: JSON.stringify({ appraisalPeriod: "July 2026", results, employee_id: "u-sup", employee_name: "Someone Else", department: "Finance", tenant_id: "t2", status: "completed" }) });
    expect(ref.stub.writes[0]!.body).toMatchObject({ employee_id: "u-emp", employee_name: "Jane Doe", department: "Engineering", tenant_id: "t1", status: "draft" });
  });

  it("rejects a feedback score above 100 and a draft with no period or rows", async () => {
    ref.stub.reset();
    expect((await call("tok-employee", "/supervisor-feedback", { method: "POST", body: JSON.stringify({ answers: [], generalFeedback: "x", totalScore: 101 }) })).status).toBe(422);
    expect((await call("tok-employee", "/appraisals", { method: "POST", body: JSON.stringify({ appraisalPeriod: "", results: { self_appraisal: [] } }) })).status).toBe(422);
    expect(ref.stub.writes).toEqual([]);
  });
});
