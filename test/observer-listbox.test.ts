import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { bootReference, type Reference } from "../src/web/harness";
import { observeOnWeb } from "../src/observer/record";
import type { StepDef } from "../src/spec";
import type { Trace } from "../src/trace";

const have = existsSync(".work/web-ref/package.json");
let ref: Reference;
let trace: Trace;

const steps: StepDef[] = [
  { do: { kind: "open", route: "/supervisorportal/leave-applications" }, until: { role: "heading", name: "Leave Requests" } },
  { do: { kind: "tap", role: "combobox", name: "Select Department:" } },
  { do: { kind: "tap", role: "option", name: "Design" } },
];

beforeAll(async () => {
  if (!have) return;
  ref = await bootReference({ fixturePath: "phase1/leave/fixtures.json" });
  trace = await observeOnWeb(ref, "tok-supervisor", steps, "listbox");
}, 600_000);
afterAll(async () => {
  await ref?.close();
});

describe.skipIf(!have)("observing a custom dropdown", () => {
  it("records the open list of choices, which hides the page behind it", () => {
    const open = trace.steps[1]!.semantic;
    expect(open.map((n) => n.role)).toEqual(["listbox"]);
    expect(JSON.stringify(open)).toContain("Design");
  });

  it("records the filtered page once a choice is made", () => {
    expect(JSON.stringify(trace.steps[2]!.semantic)).toContain("No leave requests found");
  });
});
