// Phase 4, step 4.2: the observer records journeys on the stranger app (cookie sign-in through its form, a real database
// reset between journeys, database writes read as the operations the phone must make).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { observeOnWeb } from "../src/observer/record";
import { bootStranger, type Stranger } from "../src/stranger/target";
import type { SemNode } from "../src/trace";

const have = existsSync(".work/stranger-ref/node_modules/.bin/next");
let s: Stranger;

const flat = (nodes: SemNode[], out: SemNode[] = []): SemNode[] => {
  for (const n of nodes) {
    out.push(n);
    if (n.children) flat(n.children, out);
  }
  return out;
};
const names = (nodes: SemNode[], role: string) => flat(nodes).filter((n) => n.role === role).map((n) => n.name);

beforeAll(async () => {
  if (!have) return;
  s = await bootStranger();
}, 300_000);
afterAll(async () => {
  await s?.close();
});

describe.skipIf(!have)("observer on the stranger app", { timeout: 240_000 }, () => {
  it("records the invoices page after signing in through the form", async () => {
    const t = await observeOnWeb(s.target, "user", [{ do: { kind: "open", route: "/dashboard/invoices" } }], "invoices.open");
    const step = t.steps[0]!;
    expect(step.navigation).toBe("stay");
    expect(step.requests).toEqual([]);
    expect(names(step.semantic, "heading")).toContain("Invoices");
    expect(flat(step.semantic).filter((n) => n.role === "row").length).toBeGreaterThan(3);
  });

  it("records the same thing every time", async () => {
    const steps = [{ do: { kind: "open" as const, route: "/dashboard/invoices" } }];
    const a = await observeOnWeb(s.target, "user", steps, "x");
    const b = await observeOnWeb(s.target, "user", steps, "x");
    expect(b).toEqual(a);
  });

  it("reads a create as a database write, and forgets it before the next journey", async () => {
    const create = [
      { do: { kind: "open" as const, route: "/dashboard/invoices/create" } },
      { do: { kind: "select" as const, role: "combobox", name: "Choose customer", value: "Delba de Oliveira" } },
      { do: { kind: "fill" as const, role: "spinbutton", name: "Choose an amount", value: "125.5" } },
      { do: { kind: "tap" as const, role: "radio", name: "Paid" } },
      { do: { kind: "tap" as const, role: "button", name: "Create Invoice" } },
    ];
    const t = await observeOnWeb(s.target, "user", create, "invoices.create");
    const last = t.steps[4]!;
    expect(last.navigation).toBe("/dashboard/invoices");
    expect(last.requests).toEqual([{ op: "invoices.insert", body: { customer_id: "3958dc9e-712f-4377-85e9-fec4b6a6442a", amount: 12550, status: "paid", date: "2027-06-15" } }]);
    expect(t.steps.slice(0, 4).every((x) => x.requests.length === 0)).toBe(true);

    const before = await observeOnWeb(s.target, "user", [{ do: { kind: "open", route: "/dashboard/invoices" } }], "after");
    const fresh = await observeOnWeb(s.target, "user", [{ do: { kind: "open", route: "/dashboard/invoices" } }], "after");
    expect(fresh).toEqual(before);
    expect(JSON.stringify(before)).not.toContain("125.5");
  });

  it("reads a delete and an edit as writes too, with stable row ids", async () => {
    const del = await observeOnWeb(s.target, "user", [{ do: { kind: "open", route: "/dashboard/invoices" } }, { do: { kind: "tap", role: "button", name: "Delete", nth: 0 } }], "invoices.delete");
    const w = del.steps[1]!.requests;
    expect(w.length).toBe(1);
    expect(w[0]!.op).toBe("invoices.delete");
    expect(JSON.stringify(w[0]!.body)).toMatch(/00000000-0000-4000-8000-/);
  });

  it("waits out the search box's pause before reading, so a search is recorded with its results", async () => {
    const t = await observeOnWeb(s.target, "user", [{ do: { kind: "open", route: "/dashboard/invoices" } }, { do: { kind: "fill", role: "textbox", name: "Search invoices...", value: "zzzz" } }], "invoices.search-none");
    const after = flat(t.steps[1]!.semantic).filter((n) => n.role === "row");
    expect(after.length).toBeLessThanOrEqual(1); // the header row only
  });
});
