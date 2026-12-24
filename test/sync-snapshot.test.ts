import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { diffSnapshots, snapshotSpecs, snapshotWeb } from "../src/sync/snapshot";
import type { Spec } from "../src/spec";

const dirs: string[] = [];
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "web-"));
  dirs.push(root);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
  return root;
}
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const ACTIONS = (select: string, extra = "") => `"use server";
import { createClient } from "@/utils/supabase/server";
export async function listItems(tenant: string) {
  // fetch the rows
  const supabase = await createClient();
  return supabase.from("items").select("${select}").eq("tenant_id", tenant);
}
export async function removeItem(id: number) {
  const supabase = await createClient();
  return supabase.from("items").delete().eq("id", id);${extra}
}
`;
const PAGE = `import { listItems } from "../actions";
export default async function Page() { await listItems("t"); return null; }
`;
const NEWPAGE = `import { removeItem } from "../../actions";
export default async function Page() { await removeItem(1); return null; }
`;
const base = (select: string, extra = "") => ({ "app/actions.ts": ACTIONS(select, extra), "app/items/page.tsx": PAGE });

const HELPER_ACTIONS = (col: string) => `"use server";
async function attach(rows: unknown[]) {
  return db.from("steps").select("${col}").in("id", rows);
}
export async function listItems(tenant: string) {
  const rows = await db.from("items").select("id").eq("tenant_id", tenant);
  return attach(rows);
}
`;

describe("snapshot of the web app", () => {
  it("includes what the same file's helper functions the action calls ask for (a renamed column in a helper is a change)", () => {
    const before = snapshotWeb(tree({ "app/actions.ts": HELPER_ACTIONS("kind, reason"), "app/items/page.tsx": PAGE }));
    const after = snapshotWeb(tree({ "app/actions.ts": HELPER_ACTIONS("kind, decision_reason"), "app/items/page.tsx": PAGE }));
    expect(diffSnapshots(before, after)).toEqual([
      { kind: "action-changed", route: "/items", action: "app/actions.ts#listItems", params: null, tables: null, literalsAdded: ["kind, decision_reason"], literalsRemoved: ["kind, reason"] },
    ]);
  });

  it("records each route with the actions it reaches: parameters, tables and the strings in the body", () => {
    const s = snapshotWeb(tree(base("id, first_name")));
    expect(Object.keys(s.routes)).toEqual(["/items"]);
    const a = s.routes["/items"]!.actions.find((x) => x.id === "app/actions.ts#listItems")!;
    expect(a.params).toBe("tenant: string");
    expect(a.tables).toEqual(["items"]);
    expect(a.literals).toEqual(expect.arrayContaining(["id, first_name", "items", "tenant_id"]));
  });

  it("reports a renamed column and a new route, and nothing for comments or spacing", () => {
    const before = snapshotWeb(tree(base("id, first_name")));
    const after = snapshotWeb(tree({ ...base("id, given_name", "\n  // extra comment\n"), "app/items/new/page.tsx": NEWPAGE }));
    const changes = diffSnapshots(before, after);
    expect(changes).toEqual([
      { kind: "route-added", route: "/items/new" },
      { kind: "action-changed", route: "/items", action: "app/actions.ts#listItems", params: null, tables: null, literalsAdded: ["id, given_name"], literalsRemoved: ["id, first_name"] },
    ]);
  });

  it("reports an action whose parameters changed", () => {
    const before = snapshotWeb(tree(base("id")));
    const after = snapshotWeb(tree({ ...base("id"), "app/actions.ts": ACTIONS("id").replace("tenant: string", "tenant: string, page: number") }));
    expect(diffSnapshots(before, after)).toEqual([{ kind: "action-changed", route: "/items", action: "app/actions.ts#listItems", params: { before: "tenant: string", after: "tenant: string, page: number" }, tables: null, literalsAdded: [], literalsRemoved: [] }]);
  });

  it("is empty when nothing a person or the phone would notice changed", () => {
    const a = snapshotWeb(tree(base("id")));
    const b = snapshotWeb(tree(base("id", "\n\n   ")));
    expect(diffSnapshots(a, b)).toEqual([]);
  });

  it("reports a removed route", () => {
    const before = snapshotWeb(tree(base("id")));
    const after = snapshotWeb(tree({ "app/actions.ts": ACTIONS("id") }));
    expect(diffSnapshots(before, after)).toEqual([{ kind: "route-removed", route: "/items" }]);
  });
});

const spec = (id: string, nodes: { role: string; name?: string }[], ops: string[] = []): Spec =>
  ({ id, as: "tok", given: {}, when: [], then: { id, version: 1, steps: [{ action: "open /items", navigation: "/items", requests: ops.map((op) => ({ op })), semantic: nodes }] } }) as unknown as Spec;

describe("snapshot of recorded specs", () => {
  it("reports a new button and a changed request by what a person sees, ignoring unchanged specs", () => {
    const before = snapshotSpecs([spec("a", [{ role: "heading", name: "Items" }]), spec("b", [{ role: "button", name: "Save" }])]);
    const after = snapshotSpecs([spec("a", [{ role: "heading", name: "Items" }, { role: "button", name: "Export" }]), spec("b", [{ role: "button", name: "Save" }]), spec("c", [{ role: "link", name: "Home" }])]);
    expect(diffSnapshots(before, after)).toEqual([
      { kind: "spec-changed", spec: "a", nodesAdded: ['button "Export"'], nodesRemoved: [], requestsAdded: [], requestsRemoved: [] },
      { kind: "spec-added", spec: "c" },
    ]);
  });
  it("names removed nodes and changed requests", () => {
    const before = snapshotSpecs([spec("a", [{ role: "button", name: "Save" }], ["items.insert"])]);
    const after = snapshotSpecs([spec("a", [{ role: "button", name: "Store" }], ["items.upsert"])]);
    expect(diffSnapshots(before, after)).toEqual([{ kind: "spec-changed", spec: "a", nodesAdded: ['button "Store"'], nodesRemoved: ['button "Save"'], requestsAdded: ["items.upsert"], requestsRemoved: ["items.insert"] }]);
  });
});
