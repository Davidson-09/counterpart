import { describe, it, expect } from "vitest";
import { mergeContracts, adaptersFromSlice, uniqueSpecs } from "../src/target/combined";

const op = (id: string, extra: object = {}) => ({ operationId: id, ...extra });
const doc = (paths: Record<string, Record<string, object>>, schemas: Record<string, object> = {}) => ({ openapi: "3.1.0", info: { title: "t", version: "1" }, paths, components: { schemas } });

describe("merging slices' contracts into one", () => {
  it("takes every path and every method from every slice, and every schema", () => {
    const a = doc({ "/account": { get: op("getAccount") } }, { Account: { type: "object" } });
    const b = doc({ "/account": { patch: op("updateAccount") }, "/pricing/prices": { get: op("listPrices") } }, { Price: { type: "object" } });
    const { contract, conflicts } = mergeContracts([a, b]);
    expect(Object.keys(contract.paths).sort()).toEqual(["/account", "/pricing/prices"]);
    expect(Object.keys(contract.paths["/account"]).sort()).toEqual(["get", "patch"]);
    expect(Object.keys(contract.components.schemas).sort()).toEqual(["Account", "Price"]);
    expect(conflicts).toEqual([]);
  });
  it("says so when two slices define the same operation or schema differently, and keeps the later one", () => {
    const a = doc({ "/account": { get: op("getAccount", { summary: "old" }) } }, { Account: { type: "object", required: ["id"] } });
    const b = doc({ "/account": { get: op("getAccount", { summary: "new" }) } }, { Account: { type: "object", required: ["id", "email"] } });
    const { contract, conflicts } = mergeContracts([a, b]);
    expect((contract.paths["/account"] as any).get.summary).toBe("new");
    expect(conflicts).toEqual(["GET /account is defined differently by two slices", "schema Account is defined differently by two slices"]);
  });
  it("is quiet when two slices define the same thing the same way", () => {
    const a = doc({ "/auth/token": { post: op("signIn") } }, { Session: { type: "object" } });
    expect(mergeContracts([a, JSON.parse(JSON.stringify(a))]).conflicts).toEqual([]);
  });
});

describe("giving each slice its own adapters file", () => {
  it("points a generated route at the slice's adapters, wherever the route sits", () => {
    const route = 'import * as adapters from "../../_adapters";\nexport const GET = 1;\n';
    expect(adaptersFromSlice(route, "pricing")).toBe('import * as adapters from "../../_adapters_pricing";\nexport const GET = 1;\n');
    expect(adaptersFromSlice("export const x = 1;", "pricing")).toBe("export const x = 1;");
    // The generator writes the app's own alias form.
    expect(adaptersFromSlice('import * as adapters from "@/app/api/mobile/v1/_adapters";', "home")).toBe('import * as adapters from "@/app/api/mobile/v1/_adapters_home";');
    expect(adaptersFromSlice('import { getSession } from "@/app/api/mobile/v1/_session";', "home")).toBe('import { getSession } from "@/app/api/mobile/v1/_session";');
  });
});

describe("one list of specs for the whole app", () => {
  it("keeps one copy of a spec two slices share, and says when two copies of an id disagree", () => {
    const s = (id: string, v = "a") => ({ id, then: { steps: [v] }, when: [] }) as any;
    const r = uniqueSpecs([[s("a"), s("b")], [s("b"), s("c")]]);
    expect(r.specs.map((x: any) => x.id)).toEqual(["a", "b", "c"]);
    expect(r.conflicts).toEqual([]);
    expect(uniqueSpecs([[s("b", "x")], [s("b", "y")]]).conflicts).toEqual(["spec b differs between two slices; the first one is used"]);
  });
});
