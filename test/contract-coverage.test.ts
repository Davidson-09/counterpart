import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { contractCoverage, screenRoutes } from "../src/contract/coverage";

const root = mkdtempSync(path.join(os.tmpdir(), "cov-"));
const file = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
file("app/actions/notes.ts", `"use server";\nexport async function listNotes() {}\nexport const addNote = async () => {};\nexport async function purge() {}\n`);
file("app/notes/page.tsx", `"use client";\nimport { listNotes, addNote, purge } from "../actions/notes";\nexport default function P() { return null; }\n`);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const op = (source: string) => ({ operationId: "x", "x-source": source });
const doc = { paths: { "/notes": { get: op("app/actions/notes.ts#listNotes"), post: op("app/actions/notes.ts#gone") } } };

describe("contract coverage", () => {
  it("sorts every action a screen reaches into covered, excused or missing", () => {
    const r = contractCoverage(root, ["/notes"], doc, { "app/actions/notes.ts#purge": "admin only, imported but not shown" });
    expect(r.covered).toEqual(["app/actions/notes.ts#listNotes"]);
    expect(r.excused).toEqual(["app/actions/notes.ts#purge"]);
    expect(r.missing).toEqual(["app/actions/notes.ts#addNote"]);
  });

  it("does not mistake an exported type for an action", () => {
    file("app/actions/shapes.ts", `"use server";\nexport type Note = { id: number };\nexport interface Tag { id: number }\nexport async function listTags() {}\n`);
    file("app/tags/page.tsx", `"use client";\nimport { listTags, type Note, Tag } from "../actions/shapes";\nexport default function P() { return null; }\n`);
    expect(contractCoverage(root, ["/tags"], { paths: {} }).missing).toEqual(["app/actions/shapes.ts#listTags"]);
  });

  it("takes a slice's screens to be the routes its checkpoints implement, not every page a journey lands on", () => {
    file("cp/01/src/screens/a.ts", `export const a: RouteDef = { pattern: "/notes", create };`);
    file("cp/02/src/screens/b.ts", `export const b: RouteDef = {\n  pattern: "/notes/[id]",\n  create,\n};`);
    expect(screenRoutes(path.join(root, "cp"))).toEqual(["/notes", "/notes/[id]"]);
  });

  it("leaves out what one server action calls on another: no screen calls that itself", () => {
    file("app/actions/mail.ts", `"use server";\nexport async function send() {}\n`);
    file("app/actions/orders.ts", `"use server";\nimport { send } from "./mail";\nexport async function order() { await send(); }\n`);
    file("app/orders/page.tsx", `"use client";\nimport { order } from "../actions/orders";\nexport default function P() { return null; }\n`);
    expect(contractCoverage(root, ["/orders"], { paths: {} }).missing).toEqual(["app/actions/orders.ts#order"]);
  });

  it("reports an operation whose source no screen reaches, and an excuse that no longer applies", () => {
    const r = contractCoverage(root, ["/notes"], doc, { "app/actions/notes.ts#vanished": "old" });
    expect(r.unknownSources).toEqual(["app/actions/notes.ts#gone"]);
    expect(r.staleExcuses).toEqual(["app/actions/notes.ts#vanished"]);
  });
});
