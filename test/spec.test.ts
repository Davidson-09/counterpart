import { describe, it, expect } from "vitest";
import { actionSchema, describeAction, specSchema } from "../src/spec";

describe("describeAction", () => {
  it("renders target-neutral action strings", () => {
    expect(describeAction({ kind: "open", route: "/appraisals" })).toBe("open /appraisals");
    expect(describeAction({ kind: "tap", role: "button", name: "Submit Evaluation" })).toBe("tap button 'Submit Evaluation'");
    expect(describeAction({ kind: "tap", role: "button", name: "visibility", within: "2025 Dec 10, 2025 Completed" })).toBe(
      "tap button 'visibility' in '2025 Dec 10, 2025 Completed'",
    );
    expect(describeAction({ kind: "tap", role: "row", name: "View leave request from Jane Doe", nth: 2 })).toBe("tap row 'View leave request from Jane Doe' #2");
    expect(describeAction({ kind: "fill", role: "textbox", name: "Overall Feedback", value: "ok" })).toBe("fill textbox 'Overall Feedback' with 'ok'");
    expect(describeAction({ kind: "fill", role: "spinbutton", name: "Max score: 15", value: "12", nth: 0 })).toBe("fill spinbutton 'Max score: 15' #0 with '12'");
  });
});

describe("specSchema", () => {
  it("rejects an unknown action kind", () => {
    const bad = { version: 1, id: "x", given: { fixture: "f", now: "2026-06-15T10:00:00Z", as: "tok" }, when: [{ do: { kind: "swipe" } }], then: { version: 1, id: "x", steps: [] }, dynamic: [] };
    expect(specSchema.safeParse(bad).success).toBe(false);
  });
});

describe("select action", () => {
  it("is part of the shared vocabulary and is described like the others", () => {
    const a = actionSchema.parse({ kind: "select", role: "combobox", name: "Leave Type", value: "Annual Leave" });
    expect(describeAction(a)).toBe("select combobox 'Leave Type' = 'Annual Leave'");
  });
});
