// Phase 4, step 4.3: the lens finds what a screen reads as well as what it calls. In the stranger app, reads are plain
// server-side functions (app/lib/data.ts, not 'use server') written as raw SQL, not Supabase calls.
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { inventory } from "../src/lens/inventory";

const ROOT = ".work/stranger-ref";
const have = existsSync(`${ROOT}/tsconfig.json`);
const screen = (route: string) => inventory(ROOT, { routes: [route] })[0]!;
const ids = (xs: { file: string; name: string }[]) => xs.map((x) => `${x.file}#${x.name}`);

describe.skipIf(!have)("lens on the stranger app", () => {
  it("finds the reads of the invoices page, with the tables their SQL touches", () => {
    const s = screen("/dashboard/invoices");
    expect(ids(s.reads)).toEqual(["app/lib/data.ts#fetchFilteredInvoices", "app/lib/data.ts#fetchInvoicesPages"]);
    expect(s.reads.find((r) => r.name === "fetchFilteredInvoices")!.tables).toEqual(["customers", "invoices"]);
    expect(ids(s.actions)).toEqual(["app/lib/actions.ts#deleteInvoice"]);
    expect(s.actions[0]!.tables).toEqual(["invoices"]);
  });

  it("finds the read and the action of the create page", () => {
    const s = screen("/dashboard/invoices/create");
    expect(ids(s.reads)).toEqual(["app/lib/data.ts#fetchCustomers"]);
    expect(ids(s.actions)).toEqual(["app/lib/actions.ts#createInvoice"]);
  });

  it("finds the reads and the action of the edit page", () => {
    const s = screen("/dashboard/invoices/[id]/edit");
    expect(ids(s.reads)).toEqual(["app/lib/data.ts#fetchCustomers", "app/lib/data.ts#fetchInvoiceById"]);
    expect(ids(s.actions)).toEqual(["app/lib/actions.ts#updateInvoice"]);
  });

  it("finds the sign-in action of the login page", () => {
    expect(ids(screen("/login").actions)).toEqual(["app/lib/actions.ts#authenticate"]);
  });

  it("still reports no reads for an app whose data layer is only 'use server' actions", () => {
    const s = inventory(".work/web-ref", { routes: ["/appraisals"] })[0];
    if (s) expect(s.reads).toEqual([]);
  });
});
