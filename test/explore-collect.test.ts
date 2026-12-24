import { describe, it, expect } from "vitest";
import { collect } from "../src/discover/explore";
import type { SemNode } from "../src/trace";

const tree: SemNode[] = [
  { role: "combobox" },
  { role: "textbox", name: "Name of employee covering you" },
  { role: "textbox" },
  { role: "spinbutton", name: "Number of working days" },
  { role: "textbox" },
  { role: "button", name: "Submit Application" },
  { role: "button" },
  { role: "generic", children: [{ role: "textbox" }] },
];

describe("collecting what a person could act on", () => {
  const els = collect(tree);
  it("includes form fields that have no accessible name, addressed by name '' and their index among unnamed ones", () => {
    expect(els.filter((e) => e.role === "textbox" && e.name === "").map((e) => e.nth)).toEqual([0, 1, 2]);
    expect(els.find((e) => e.role === "combobox")).toMatchObject({ name: "", nth: 0 });
  });
  it("keeps counting named fields separately", () => {
    expect(els.find((e) => e.name === "Name of employee covering you")!.nth).toBe(0);
  });
  it("still ignores buttons and links that have no name: there is nothing to tap them by", () => {
    expect(els.some((e) => e.role === "button" && e.name === "")).toBe(false);
  });
});
