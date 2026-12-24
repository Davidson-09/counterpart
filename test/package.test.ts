// What ships: the product code must stand on its own. Nothing it imports may live in a folder that holds the factory's own
// test data (phase0 ... phase7, test, openspec), and nothing it reads at start-up may be a file that is not shipped.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { manifestSchema } from "../src/target/manifest";
import { MASK, type Journey } from "../src/journey";
import { PRODUCT_COMMANDS } from "../bin/commands.mjs";

const entries = PRODUCT_COMMANDS.map((c: string) => `scripts/${c}.ts`);

describe("the shipped code stands on its own", () => {
  it("every command is a real script", () => {
    for (const e of entries) expect(existsSync(e), e).toBe(true);
  });

  it("nothing a command imports lives outside src/ and scripts/", async () => {
    const r = await build({ entryPoints: entries, bundle: true, write: false, metafile: true, platform: "node", format: "esm", packages: "external", outdir: "/tmp/counterpart-closure", logLevel: "silent" });
    const own = Object.keys(r.metafile.inputs).filter((p) => !p.includes("node_modules"));
    expect(own.filter((p) => !/^(src|scripts)\//.test(p))).toEqual([]);
    expect(own.length).toBeGreaterThan(50);
  });

  it("only these outside packages are needed at run time, and package.json lists each as a dependency", async () => {
    const r = await build({ entryPoints: entries, bundle: true, write: false, metafile: true, platform: "node", format: "esm", packages: "external", outdir: "/tmp/counterpart-closure", logLevel: "silent" });
    const used = new Set<string>();
    for (const o of Object.values(r.metafile.outputs)) for (const i of o.imports) if (i.external && !i.path.startsWith("node:")) used.add(i.path.split("/").slice(0, i.path.startsWith("@") ? 2 : 1).join("/"));
    const deps = Object.keys(JSON.parse(readFileSync("package.json", "utf8")).dependencies ?? {});
    expect([...used].filter((u) => !deps.includes(u))).toEqual([]);
  });
});

describe("what used to live in a test-data folder is now part of the product", () => {
  it("the journey type and the fields the differ ignores come from src/journey", () => {
    const j: Journey = { id: "a", as: "ada", steps: [] };
    expect(j.id).toBe("a");
    expect(MASK).toContain("created_at");
  });
  it("the worked example the manifest brief shows is shipped, valid, and has nothing private in it", () => {
    const text = readFileSync("templates/manifest-example.json", "utf8");
    expect(() => manifestSchema.parse(JSON.parse(text))).not.toThrow();
    expect(text).not.toMatch(/strongbridge|laju|\.work\/|\/Users\//i);
  });
});
