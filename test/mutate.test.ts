import { describe, it, expect } from "vitest";
import { Project } from "ts-morph";
import { generateMutants, applyMutant } from "../src/mutate/mutators";

const SRC = `import type { Screen } from "../protocol";
export function create(ctx: any): Screen {
  let items: { id: number; status: string }[] = [];
  return {
    async load() {
      items = await ctx.api.list();
    },
    view() {
      return [
        { role: "heading", name: "Your items" },
        { role: "button", name: "Add", onTap: () => ctx.navigate("/items/new") },
        ...items.map((i) => ({ role: "row", name: i.status === "open" ? "Open" : "Closed" })),
      ];
    },
  };
}
`;

const operators = (src = SRC) => generateMutants(src, "x.ts").map((m) => m.operator);

describe("generated mutants", () => {
  it("covers the kinds of mistake the Phase 0 exit test planted by hand", () => {
    const ops = new Set(operators());
    for (const o of ["string-literal", "route-literal", "drop-array-element", "drop-statement", "negate-condition", "flip-comparison"]) {
      expect(ops, o).toContain(o);
    }
  });
  it("every mutant changes the source and carries a human-readable description and line", () => {
    for (const m of generateMutants(SRC, "x.ts")) {
      expect(applyMutant(SRC, m)).not.toBe(SRC);
      expect(m.description.length).toBeGreaterThan(5);
      expect(m.line).toBeGreaterThan(0);
    }
  });
  it("mutates a visible label and a navigation target", () => {
    const ms = generateMutants(SRC, "x.ts");
    expect(ms.some((m) => m.operator === "string-literal" && applyMutant(SRC, m).includes('"Your items~"'))).toBe(true);
    expect(ms.some((m) => m.operator === "route-literal" && applyMutant(SRC, m).includes('"/items/new~"'))).toBe(true);
  });
  it("removes an awaited API call and an array element", () => {
    const ms = generateMutants(SRC, "x.ts");
    const drop = ms.find((m) => m.operator === "drop-statement")!;
    expect(applyMutant(SRC, drop)).not.toContain("ctx.api.list()");
    expect(ms.filter((m) => m.operator === "drop-array-element").length).toBeGreaterThanOrEqual(2);
  });
  it("does not mutate imports, types or comments", () => {
    const ms = generateMutants(`// "comment string"\nimport type { A } from "../protocol";\ntype T = "a" | "b";\nexport const x = 1;\n`, "x.ts");
    expect(ms.filter((m) => m.operator === "string-literal")).toEqual([]);
  });
  it("is deterministic: the same source gives the same mutants in the same order", () => {
    const a = generateMutants(SRC, "x.ts").map((m) => `${m.operator}@${m.start}`);
    const b = generateMutants(SRC, "x.ts").map((m) => `${m.operator}@${m.start}`);
    expect(a).toEqual(b);
  });
  it("most mutants still parse; the few that cannot are marked so they are not counted as caught bugs", () => {
    const ms = generateMutants(SRC, "x.ts");
    const proj = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });
    let broken = 0;
    for (const m of ms) {
      const f = proj.createSourceFile("m.ts", applyMutant(SRC, m), { overwrite: true });
      if (f.getPreEmitDiagnostics().some((d) => d.getCode() < 2000)) broken++; // syntax errors only (1xxx)
    }
    expect(broken).toBe(0);
  });
});
