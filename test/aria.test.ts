import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseAria, mainContent } from "../src/observer/aria";

const fx = (n: string) => readFileSync(new URL(`./fixtures/aria/${n}.yml`, import.meta.url), "utf8");

describe("parseAria", () => {
  it("parses roles, names, nesting and inline text", () => {
    const [main] = parseAria(fx("list"));
    expect(main).toMatchObject({ role: "main" });
    const kids = main!.children!;
    expect(kids[0]).toEqual({ role: "heading", name: "Performance Appraisal" });
    expect(kids[1]).toEqual({ role: "paragraph", name: "Self-assess your performance for the period" });
    expect(kids[2]).toEqual({ role: "button", name: "Start New Appraisal" });
    const table = kids[4]!;
    expect(table.role).toBe("table");
    const row = table.children![1]!.children![0]!;
    expect(row).toMatchObject({ role: "row", name: "2026 Jun 10, 2026 Draft edit" });
    expect(row.children!.map((c) => c.name)).toEqual(["2026", "Jun 10, 2026", "Draft", "edit"]);
    expect(row.children![3]!.children).toEqual([{ role: "button", name: "edit" }]);
  });

  it("drops property lines like /url and /placeholder", () => {
    const [main] = parseAria(fx("detail"));
    const nav = main!.children![0]!;
    expect(nav).toMatchObject({ role: "navigation", name: "Breadcrumb" });
    expect(nav.children).toEqual([{ role: "link", name: "My appraisals" }, { role: "text", name: "/ Jane Doe" }]);
  });

  it("treats quoted inline text as the name for content roles, and ignores [attrs]", () => {
    const [main] = parseAria(fx("detail"));
    const k = main!.children!;
    expect(k[1]).toEqual({ role: "heading", name: "Jane Doe · 2025 Completed" });
    expect(k[2]).toEqual({ role: "paragraph", name: "Engineering · Supervisor: Sam Okafor" });
    expect(k[3]!.children![0]).toEqual({ role: "tab", name: "Self appraisal" });
    expect(k[4]).toEqual({ role: "term", name: "Employee" });
    expect(k[5]).toEqual({ role: "definition", name: "Jane Doe" });
  });

  it("reads a YAML-quoted key with an inline value as a form control value", () => {
    const [main] = parseAria(fx("form"));
    const row = main!.children![1]!;
    const spin = row.children![0]!.children![0]!;
    expect(spin).toEqual({ role: "spinbutton", name: "Max score: 15", value: "0" });
    expect(row.children![0]!.children![1]).toEqual({ role: "text", name: "/ 15" });
    expect(main!.children![0]).toEqual({ role: "textbox", name: "Overall Feedback" });
    expect(row.children![1]!.children).toEqual([{ role: "textbox", name: "Specific feedback..." }]);
  });

  it("handles an unnamed role with children", () => {
    const [main] = parseAria(fx("form"));
    expect(main!.children![1]!.children![1]).toMatchObject({ role: "cell" });
    expect(main!.children![1]!.children![1]!.name).toBeUndefined();
  });
});

describe("form control content", () => {
  it("a textarea's text child becomes the control's value, like an input's", () => {
    const [n] = parseAria('- textbox "Overall Feedback":\n  - text: Clear direction and fair workloads.\n');
    expect(n).toEqual({ role: "textbox", name: "Overall Feedback", value: "Clear direction and fair workloads." });
  });
  it("leaves a textbox with other children alone", () => {
    const [n] = parseAria('- textbox "x":\n  - button "clear"\n');
    expect(n!.children).toEqual([{ role: "button", name: "clear" }]);
  });
});

describe("mainContent", () => {
  it("returns the children of the main landmark, dropping the chrome around it", () => {
    const tree = parseAria("- link \"skip\"\n" + fx("detail"));
    const content = mainContent(tree);
    expect(content[0]).toMatchObject({ role: "navigation" });
    expect(content.some((n) => n.role === "link" && n.name === "skip")).toBe(false);
  });
});
