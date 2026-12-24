import { describe, it, expect } from "vitest";
import { diffTraces, checkPayloadSufficiency } from "../src/differ";
import type { Trace } from "../src/trace";

// A small but realistic journey: open the appraisals list, then open one appraisal.
const web: Trace = {
  version: 1,
  id: "appraisals.list-then-detail",
  steps: [
    {
      action: "open /appraisals",
      navigation: "stay",
      requests: [{ op: "appraisals.list", body: { employeeId: "e1" } }],
      semantic: [
        { role: "heading", name: "My appraisals" },
        { role: "button", name: "New appraisal" },
        {
          role: "list",
          name: "Appraisals",
          children: [
            { role: "listitem", name: "Q4 2026 appraisal, Submitted" },
            { role: "listitem", name: "Q3 2026 appraisal, Completed" },
          ],
        },
      ],
    },
    {
      action: "tap listitem 'Q4 2026 appraisal, Submitted'",
      navigation: "/appraisals/42",
      requests: [{ op: "appraisals.get", body: { id: 42 } }],
      semantic: [
        { role: "heading", name: "Q4 2026 appraisal" },
        { role: "textbox", name: "Supervisor comments", value: "Strong quarter." },
        { role: "button", name: "Back" },
      ],
    },
  ],
};

const clone = <T,>(x: T): T => structuredClone(x);

describe("traces that must match", () => {
  it("identical traces have no diffs", () => {
    expect(diffTraces(web, clone(web))).toEqual([]);
  });

  it("ignores layout-only wrappers (generic, none, presentation, unnamed group)", () => {
    const mobile = clone(web);
    const s0 = mobile.steps[0]!;
    s0.semantic = [
      {
        role: "generic",
        children: [
          { role: "heading", name: "My appraisals" },
          { role: "group", children: [{ role: "button", name: "New appraisal" }] },
        ],
      },
      { role: "presentation", children: [s0.semantic[2]!] },
    ];
    expect(diffTraces(web, mobile)).toEqual([]);
  });

  it("treats runs of whitespace in names as one space", () => {
    const mobile = clone(web);
    mobile.steps[0]!.semantic[1] = { role: "button", name: "New   appraisal " };
    expect(diffTraces(web, mobile)).toEqual([]);
  });

  it("ignores request order (parallel fetches are unordered)", () => {
    const a = clone(web);
    const b = clone(web);
    a.steps[0]!.requests = [
      { op: "appraisals.list", body: { employeeId: "e1" } },
      { op: "profile.get", body: {} },
    ];
    b.steps[0]!.requests = [
      { op: "profile.get", body: {} },
      { op: "appraisals.list", body: { employeeId: "e1" } },
    ];
    expect(diffTraces(a, b)).toEqual([]);
  });

  it("ignores masked body fields, and only when they are masked", () => {
    const a = clone(web);
    const b = clone(web);
    a.steps[1]!.requests = [{ op: "appraisals.submit", body: { id: 42, submitted_at: "2026-01-01T00:00:00Z" } }];
    b.steps[1]!.requests = [{ op: "appraisals.submit", body: { id: 42, submitted_at: "2026-12-16T09:30:00Z" } }];
    expect(diffTraces(a, b, { mask: ["submitted_at"] })).toEqual([]);
    expect(diffTraces(a, b).map((d) => d.kind)).toEqual(["request-body"]);
  });
});

describe("planted bugs: every one must be caught", () => {
  type Mutator = { name: string; mutate: (t: Trace) => void; tier: "T1" | "T2"; kind: string };

  const mutators: Mutator[] = [
    {
      name: "a node is missing",
      tier: "T1",
      kind: "node-missing",
      mutate: (t) => void t.steps[0]!.semantic.splice(1, 1), // drop "New appraisal" button
    },
    {
      name: "an extra node appears",
      tier: "T1",
      kind: "node-extra",
      mutate: (t) => void t.steps[0]!.semantic.push({ role: "button", name: "Delete everything" }),
    },
    {
      name: "an accessible name is wrong",
      tier: "T1",
      kind: "name",
      mutate: (t) => void (t.steps[0]!.semantic[1] = { role: "button", name: "Create appraisal" }),
    },
    {
      name: "a role is wrong",
      tier: "T1",
      kind: "role",
      mutate: (t) => void (t.steps[0]!.semantic[1] = { role: "link", name: "New appraisal" }),
    },
    {
      name: "a field value is wrong",
      tier: "T1",
      kind: "value",
      mutate: (t) => void (t.steps[1]!.semantic[1] = { role: "textbox", name: "Supervisor comments", value: "" }),
    },
    {
      name: "meaningful nodes are reordered",
      tier: "T1",
      kind: "order",
      mutate: (t) => {
        const s = t.steps[1]!.semantic;
        [s[0], s[2]] = [s[2]!, s[0]!];
      },
    },
    {
      name: "a request is missing",
      tier: "T2",
      kind: "request-missing",
      mutate: (t) => void (t.steps[0]!.requests = []),
    },
    {
      name: "an extra request is sent",
      tier: "T2",
      kind: "request-extra",
      mutate: (t) => void t.steps[0]!.requests.push({ op: "appraisals.delete", body: { id: 1 } }),
    },
    {
      name: "a request body is wrong",
      tier: "T2",
      kind: "request-body",
      mutate: (t) => void (t.steps[1]!.requests = [{ op: "appraisals.get", body: { id: 43 } }]),
    },
    {
      name: "navigation goes to the wrong place",
      tier: "T2",
      kind: "navigation",
      mutate: (t) => void (t.steps[1]!.navigation = "/appraisals"),
    },
    {
      name: "a step is missing from the journey",
      tier: "T2",
      kind: "step-count",
      mutate: (t) => void t.steps.pop(),
    },
    {
      name: "the journey performs a different action",
      tier: "T2",
      kind: "action",
      mutate: (t) => void (t.steps[1]!.action = "tap button 'Back'"),
    },
  ];

  it.each(mutators)("$name", ({ mutate, tier, kind }) => {
    const mobile = clone(web);
    mutate(mobile);
    const diffs = diffTraces(web, mobile);
    expect(diffs.length).toBeGreaterThan(0);
    expect(diffs.some((d) => d.tier === tier && d.kind === kind)).toBe(true);
  });

  it("reports the step where the problem is", () => {
    const mobile = clone(web);
    mobile.steps[1]!.navigation = "/appraisals";
    const diffs = diffTraces(web, mobile);
    expect(diffs[0]?.step).toBe(1);
  });
});

describe("T0 payload sufficiency", () => {
  const payload = {
    appraisals: [
      { id: 42, title: "Q4 2026 appraisal", employee: { name: "Jane Doe" }, score: 4.5 },
    ],
  };

  it("passes when every dynamic value is derivable from the payload", () => {
    expect(checkPayloadSufficiency(["Jane Doe", "Q4 2026 appraisal", "4.5", "42"], payload)).toEqual([]);
  });

  it("fails for a value the payload does not carry", () => {
    const diffs = checkPayloadSufficiency(["Jane Doe", "Strong quarter."], payload);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({ tier: "T0", kind: "data-missing" });
    expect(diffs[0]?.message).toContain("Strong quarter.");
  });

  it("does not count a value that only appears as an object key", () => {
    expect(checkPayloadSufficiency(["employee"], payload)).toHaveLength(1);
  });
});

describe("names Chrome computes from a control's content", () => {
  const form = (cellName: string, score: string): Trace => ({
    version: 1,
    id: "form",
    steps: [
      {
        action: "fill",
        navigation: "stay",
        requests: [],
        semantic: [
          {
            role: "row",
            name: `Leadership 15 ${cellName}`,
            children: [
              { role: "cell", name: "Leadership" },
              { role: "cell", name: cellName, children: [{ role: "spinbutton", name: "Max score: 15", value: score }, { role: "text", name: "/ 15" }] },
            ],
          },
        ],
      },
    ],
  });

  it("does not compare the name of a cell or row that contains a form control (the browser caches it stale)", () => {
    expect(diffTraces(form("0 / 15", "12"), form("12 / 15", "12"))).toEqual([]);
  });
  it("still compares the control's own value", () => {
    const d = diffTraces(form("0 / 15", "12"), form("12 / 15", "11"));
    expect(d.map((x) => x.kind)).toContain("value");
  });
  it("still compares names of cells without controls", () => {
    const a = form("0 / 15", "12");
    const b = form("0 / 15", "12");
    (b.steps[0]!.semantic[0]!.children![0] as { name: string }).name = "Leadershp";
    expect(diffTraces(a, b).map((x) => x.kind)).toContain("name");
  });
});

describe("containment: which parent a node sits under", () => {
  const trace = (semantic: import("../src/trace").SemNode[]): Trace => ({
    version: 1,
    id: "t",
    steps: [{ action: "open /x", navigation: "stay", requests: [], semantic }],
  });
  const kinds = (a: import("../src/trace").SemNode[], b: import("../src/trace").SemNode[]) =>
    diffTraces(trace(a), trace(b)).map((d) => d.kind);

  const table = (r1: string[], r2: string[]) => [
    {
      role: "table",
      name: "Scores",
      children: [
        { role: "row", name: "Row one", children: r1.map((c) => ({ role: "cell", name: c })) },
        { role: "row", name: "Row two", children: r2.map((c) => ({ role: "cell", name: c })) },
      ],
    },
  ];

  it("catches a cell moved to another row", () => {
    const diffs = diffTraces(trace(table(["A", "B"], ["C"])), trace(table(["A"], ["B", "C"])));
    const c = diffs.filter((d) => d.kind === "containment");
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tier: "T1", step: 0 });
    expect(c[0]!.message).toContain('cell "B"');
  });

  const groups = (inGroup: boolean) => [
    {
      role: "group",
      name: "Actions",
      children: [{ role: "button", name: "Save" }, ...(inGroup ? [{ role: "button", name: "Cancel" }] : [])],
    },
    { role: "toolbar", name: "Extras", children: inGroup ? [] : [{ role: "button", name: "Cancel" }] },
  ];
  it("catches a button moved out of its group", () => {
    expect(kinds(groups(true), groups(false))).toContain("containment");
  });

  const sections = (h2Under: string) => [
    { role: "region", name: "Summary", children: [{ role: "heading", name: "Totals" }].filter(() => h2Under === "Summary") },
    { role: "region", name: "Details", children: [{ role: "heading", name: "Totals" }].filter(() => h2Under === "Details") },
  ];
  it("catches a heading moved under a different section", () => {
    const diffs = diffTraces(trace(sections("Summary")), trace(sections("Details")));
    expect(diffs.filter((d) => d.kind === "containment")).toHaveLength(1);
  });

  it("ignores extra layout wrappers", () => {
    const wrapped = table(["A", "B"], ["C"]).map((t) => ({
      ...t,
      children: t.children!.map((r) => ({
        ...r,
        children: r.children!.map((c) => ({ role: "generic", name: "", children: [c] })),
      })),
    }));
    expect(diffTraces(trace(table(["A", "B"], ["C"])), trace(wrapped))).toEqual([]);
  });

  it("matches identical trees", () => {
    expect(kinds(table(["A", "B"], ["C"]), table(["A", "B"], ["C"]))).toEqual([]);
  });

  it("does not blame a child when its parent is simply missing on mobile", () => {
    const web2 = [{ role: "region", name: "Summary", children: [{ role: "heading", name: "Totals" }] }];
    const mob2 = [{ role: "heading", name: "Totals" }];
    expect(kinds(web2, mob2)).not.toContain("containment");
  });
});

describe("transient notifications", () => {
  const toast = (t: string) => ({ role: "listitem", children: [{ role: "text", name: t }] });
  const trace = (...toasts: string[]): Trace => ({
    version: 1,
    id: "toasts",
    steps: [{ action: "a", navigation: "stay", requests: [], semantic: [{ role: "region", name: "Notifications alt+T", children: [{ role: "list", children: toasts.map(toast) }] }] }],
  });

  it("ignores older toasts, whose presence only depends on how long the run took", () => {
    expect(diffTraces(trace("Rejected"), trace("Rejected", "Approved"))).toEqual([]);
  });

  it("still compares the newest one", () => {
    expect(diffTraces(trace("Rejected"), trace("Approved", "Rejected")).length).toBeGreaterThan(0);
    expect(diffTraces(trace("Rejected"), trace()).length).toBeGreaterThan(0);
  });
});


describe("what a step copies to the clipboard", () => {
  const step = (copied?: string[]) => ({ action: "tap button 'Copy to clipboard'", navigation: "stay", requests: [], semantic: [{ role: "button", name: "Copy to clipboard" }], ...(copied ? { copied } : {}) });
  const trace = (copied?: string[]): Trace => ({ version: 1, id: "t", steps: [step(copied)] });
  it("is clean when the web and the phone copy the same text", () => {
    expect(diffTraces(trace(["git clone x\npnpm install"]), trace(["git clone x\npnpm install"]))).toEqual([]);
  });
  it("is clean when neither copies anything, so every older spec still compares the same", () => {
    expect(diffTraces(trace(), trace())).toEqual([]);
  });
  it("is red when the phone copies nothing", () => {
    const d = diffTraces(trace(["git clone x"]), trace());
    expect(d.map((x) => x.kind)).toEqual(["copy-missing"]);
    expect(d[0]!.message).toContain("git clone x");
  });
  it("is red when the phone copies something the web did not", () => {
    expect(diffTraces(trace(), trace(["oops"])).map((x) => x.kind)).toEqual(["copy-extra"]);
  });
  it("is red, and says both texts, when the two copy different text", () => {
    const d = diffTraces(trace(["git clone x"]), trace(["git clone y"]));
    expect(d.map((x) => x.kind)).toEqual(["copy-text"]);
    expect(d[0]!.message).toContain("git clone x");
    expect(d[0]!.message).toContain("git clone y");
  });
  it("counts the order: copying twice is not the same as copying once", () => {
    expect(diffTraces(trace(["a", "b"]), trace(["b", "a"])).length).toBeGreaterThan(0);
  });
});
