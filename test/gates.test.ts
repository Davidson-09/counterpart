import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { lintScreens } from "../src/gates/lint";
import { ratchet } from "../src/gates/ratchet";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "gates-"));
  mkdirSync(path.join(dir, "src/screens"), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, code: string) => writeFileSync(path.join(dir, "src/screens", name), code);

describe("lintScreens", () => {
  it("passes a clean screen", () => {
    put("ok.ts", `import type { Screen } from "../protocol";\nexport const x = (ctx: any) => ctx.now().getFullYear();\n`);
    expect(lintScreens(dir)).toEqual([]);
  });
  it.each([
    ["new Date()", `export const a = () => new Date();`, "no-clock"],
    ["Date.now()", `export const a = () => Date.now();`, "no-clock"],
    ["fetch", `export const a = () => fetch("/x");`, "no-network"],
    ["a literal URL", `export const a = "https://example.com/api";`, "no-network"],
    ["a react-native import", `import { View } from "react-native";\nexport const a = View;`, "no-ui-imports"],
    ["the browser's geolocation", `export const a = () => navigator.geolocation.getCurrentPosition(() => {});`, "no-device-api"],
    ["a bare geolocation read", `export const a = (g: any) => g.geolocation;`, "no-device-api"],
    ["toLocaleString", `export const a = (d: string) => new Date(d).toLocaleString();`, "no-device-api"],
    ["Intl", `export const a = () => new Intl.DateTimeFormat("en-US").format(0);`, "no-device-api"],
    ["the browser's clipboard", `export const a = () => navigator.clipboard.writeText("x");`, "no-device-api"],
    ["the old copy command", `export const a = () => document.execCommand("copy");`, "no-device-api"],
    ["an expo import", `import { Link } from "expo-router";\nexport const a = Link;`, "no-ui-imports"],
  ])("flags %s", (_n, code, rule) => {
    put("bad.ts", code);
    const v = lintScreens(dir);
    expect(v.map((x) => x.rule)).toContain(rule);
    expect(v[0]!.file).toContain("bad.ts");
    expect(v[0]!.line).toBe(code.split("\n").findIndex((l) => l.length > 0) + 1 || 1);
  });
  it("lets a screen ask ctx.intl", () => {
    put("intl.ts", `export const a = (ctx: any) => ctx.intl.dateTime("2026-06-13T10:00:00Z");\n`);
    expect(lintScreens(dir)).toEqual([]);
  });
  it("lets a screen ask ctx.location()", () => {
    put("loc.ts", `export const a = (ctx: any) => ctx.location();\n`);
    expect(lintScreens(dir)).toEqual([]);
  });
  it("lets a screen ask ctx.copy()", () => {
    put("copy.ts", `export const a = (ctx: any) => ctx.copy("git clone x");\n`);
    expect(lintScreens(dir)).toEqual([]);
  });
  it("does not flag the words inside comments", () => {
    put("c.ts", `// never call new Date() or fetch here\nexport const a = 1;\n`);
    expect(lintScreens(dir)).toEqual([]);
  });
});

describe("ratchet (strict xfail)", () => {
  const known = ["a", "b"];
  it("is clean when red specs are exactly the known failures", () => {
    expect(ratchet([{ id: "a", green: false }, { id: "b", green: false }, { id: "c", green: true }], known)).toEqual([]);
  });
  it("fails an unexpected pass: a known failure that turned green must be removed from the list", () => {
    const p = ratchet([{ id: "a", green: true }, { id: "b", green: false }], known);
    expect(p).toEqual([{ id: "a", kind: "unexpected-pass" }]);
  });
  it("fails a regression: a red spec that is not a known failure", () => {
    const p = ratchet([{ id: "a", green: false }, { id: "b", green: false }, { id: "c", green: false }], known);
    expect(p).toEqual([{ id: "c", kind: "regression" }]);
  });
});
