import { describe, it, expect } from "vitest";
import { crashJourney, crashReportSchema, crashTask } from "../src/sync/crash";

const report = {
  id: "c1",
  target: "typescript" as const,
  route: "/items",
  as: "tok-employee",
  breadcrumbs: [{ kind: "tap", role: "button", name: "Export CSV" }],
  error: { message: "Cannot read properties of null (reading 'rows')", stack: "at onTap (items.ts:12:9)" },
  at: "2026-12-22T10:00:00Z",
};

describe("crash report", () => {
  it("accepts a report with a route, the signed-in user's token, the last actions, and the error", () => {
    expect(crashReportSchema.parse(report).id).toBe("c1");
  });
  it("refuses a report with no route or no way to know what the person did (nothing to replay)", () => {
    expect(() => crashReportSchema.parse({ ...report, route: undefined })).toThrow();
    expect(() => crashReportSchema.parse({ ...report, breadcrumbs: undefined })).toThrow();
  });
  it("turns into a journey: open the route, then each action in order, as the same person", () => {
    const j = crashJourney(crashReport());
    expect(j).toEqual({ id: "crash.c1", as: "tok-employee", steps: [{ do: { kind: "open", route: "/items" } }, { do: { kind: "tap", role: "button", name: "Export CSV" } }] });
  });
  it("turns into a fix task for the named screen file: the error, how to reproduce, and the gate to turn green", () => {
    const t = crashTask(crashReport(), { slice: "items", screenFile: "items/src/screens/items.ts", gateCommand: "npx tsx scripts/gates.ts items", webRoot: ".work/web-ref" });
    expect(t).toMatchObject({ id: "items-crash-c1", paths: ["items/src/screens/items.ts"], specs: ["crash.c1"] });
    expect(t.brief).toContain("Cannot read properties of null (reading 'rows')");
    expect(t.brief).toContain("tap button 'Export CSV'");
    expect(t.brief).toContain("npx tsx scripts/gates.ts items");
    expect(t.brief).toMatch(/do not change any spec/i);
    expect(t.brief).not.toContain("at onTap"); // a stack can hold user data; the brief carries the message only
  });
});
function crashReport() { return crashReportSchema.parse(report); }
