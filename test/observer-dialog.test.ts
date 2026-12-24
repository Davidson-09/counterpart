import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { bootReference, type Reference } from "../src/web/harness";
import { observeOnWeb } from "../src/observer/record";
import type { StepDef } from "../src/spec";
import type { Trace } from "../src/trace";

const have = existsSync(".work/web-ref/package.json");
let ref: Reference;
let trace: Trace;

const nthSteps: StepDef[] = [
  { do: { kind: "open", route: "/supervisorportal/leave-applications" }, until: { role: "heading", name: "Leave requests" } },
  { do: { kind: "tap", role: "row", name: "View leave request from Jane Doe", nth: 1 } },
];
let nthTrace: Trace;

const steps: StepDef[] = [
  { do: { kind: "open", route: "/supervisorportal/leave-applications" }, until: { role: "heading", name: "Leave requests" } },
  { do: { kind: "tap", role: "button", name: "Approve", within: "View leave request from Jane Doe", nth: 0 } },
  { do: { kind: "tap", role: "button", name: "Approve request" } },
];

beforeAll(async () => {
  if (!have) return;
  ref = await bootReference({ fixturePath: "phase1/leave/fixtures.json" });
  trace = await observeOnWeb(ref, "tok-supervisor", steps, "dialog");
  nthTrace = await observeOnWeb(ref, "tok-supervisor", nthSteps, "dialog-nth");
}, 600_000);
afterAll(async () => {
  await ref?.close();
});

describe.skipIf(!have)("observing a dialog", () => {
  it("records the open dialog, which is all a person can act on, not the hidden page behind it", () => {
    const after = trace.steps[1]!.semantic;
    expect(after.map((n) => n.role)).toEqual(["dialog"]);
    expect(JSON.stringify(after)).toContain("Approve request");
  });

  it("goes back to the page once the dialog has closed, and records the write", () => {
    expect(trace.steps[2]!.semantic.map((n) => n.role)).toContain("heading");
    expect(trace.steps[2]!.requests.map((r) => r.op)).toContain("decide_leave.call");
  });

  it("taps the nth of several rows that share a name and opens that request's details", () => {
    expect(nthTrace.steps[1]!.semantic.map((n) => n.role)).toEqual(["dialog"]);
  });
});
