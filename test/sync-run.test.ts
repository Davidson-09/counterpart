import { describe, it, expect, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runSync } from "../src/sync/run";

const made: string[] = [];
const tmp = () => { const d = mkdtempSync(path.join(os.tmpdir(), "sync-")); made.push(d); return d; };
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const write = (root: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), t); } };
const ACTIONS = (col: string) => `"use server";\nexport async function listItems(t: string) { return db.from("items").select("${col}").eq("tenant_id", t); }\n`;
const PAGE = `import { listItems } from "../actions";\nexport default async function P() { await listItems("t"); return null; }\n`;
const spec = (id: string, buttons: string[]) => ({
  version: 1, id, given: { fixture: "f", now: "2026-06-15T10:00:00Z", as: "tok" },
  when: [{ do: { kind: "open", route: "/items" } }],
  then: { version: 1, id, steps: [{ action: "open /items", navigation: "/items", requests: [], semantic: buttons.map((b) => ({ role: "button", name: b })) }] }, dynamic: [],
});

function world() {
  const before = tmp(), after = tmp(), dir = tmp();
  write(before, { "app/actions.ts": ACTIONS("id, first_name"), "app/items/page.tsx": PAGE });
  write(after, { "app/actions.ts": ACTIONS("id, given_name"), "app/items/page.tsx": PAGE });
  const specsDir = path.join(dir, "specs");
  mkdirSync(specsDir);
  for (const id of ["items.open", "items.other"]) writeFileSync(path.join(specsDir, `${id}.spec.json`), JSON.stringify(spec(id, ["Save"])));
  const journeys = ["items.open", "items.other"].map((id) => ({ id, as: "tok", steps: [{ do: { kind: "open" as const, route: "/items" } }] }));
  const screens = [{ route: "/items", typescript: "cp/items.ts", kotlin: "cpk/Items.kt" }];
  return { before, after, dir, specsDir, journeys, screens };
}

describe("sync run", () => {
  it("finds a renamed column and a new button, records the journeys again into the proposed folder, and writes a report and delta tasks", async () => {
    const w = world();
    const recorded: string[][] = [];
    const out = await runSync({
      slice: "items", dir: w.dir, beforeRoot: w.before, afterRoot: w.after, specsDir: w.specsDir, proposedDir: path.join(w.dir, "specs-proposed"),
      journeys: w.journeys, screens: w.screens, targets: ["typescript", "kotlin"], webRoot: w.after,
      record: async (journeys, outDir) => {
        recorded.push(journeys.map((j) => j.id));
        mkdirSync(outDir, { recursive: true });
        for (const j of journeys) writeFileSync(path.join(outDir, `${j.id}.spec.json`), JSON.stringify(spec(j.id, j.id === "items.open" ? ["Save", "Export"] : ["Save"])));
      },
    });
    expect(recorded).toEqual([["items.open", "items.other"], ["items.open", "items.other"]]);
    expect(out.changes.map((c) => c.kind)).toEqual(["action-changed", "spec-changed"]);
    expect(out.tasks.map((t) => t.id)).toEqual(["items-delta-typescript-items", "items-delta-kotlin-items"]);
    expect(out.report.text).toContain("given_name");
    expect(out.report.text).toContain('button "Export"');
    expect(out.timings.totalMs).toBeGreaterThanOrEqual(0);
    expect(existsSync(path.join(w.dir, "sync/drift.txt"))).toBe(true);
    expect(JSON.parse(readFileSync(path.join(w.dir, "sync/tasks-delta.json"), "utf8")).length).toBe(2);
    // The approved specs are untouched.
    expect(JSON.parse(readFileSync(path.join(w.specsDir, "items.open.spec.json"), "utf8")).then.steps[0].semantic).toHaveLength(1);
  });

  it("with no change on the web at all it records, finds nothing, and makes no tasks", async () => {
    const w = world();
    const out = await runSync({
      slice: "items", dir: w.dir, beforeRoot: w.before, afterRoot: w.before, specsDir: w.specsDir, proposedDir: path.join(w.dir, "specs-proposed"),
      journeys: w.journeys, screens: w.screens, targets: ["typescript"], webRoot: w.before,
      record: async (journeys, outDir) => { mkdirSync(outDir, { recursive: true }); for (const j of journeys) writeFileSync(path.join(outDir, `${j.id}.spec.json`), JSON.stringify(spec(j.id, ["Save"]))); },
    });
    expect(out.changes).toEqual([]);
    expect(out.tasks).toEqual([]);
    expect(out.report.text).toContain("Nothing changed");
  });

  it("reports a journey that can no longer run on the changed web (for example a renamed field it fills by name) and carries on with the rest", async () => {
    const w = world();
    const out = await runSync({
      slice: "items", dir: w.dir, beforeRoot: w.before, afterRoot: w.before, specsDir: w.specsDir, proposedDir: path.join(w.dir, "specs-proposed"),
      journeys: w.journeys, screens: w.screens, targets: ["typescript"], webRoot: w.before,
      record: async (journeys, outDir) => {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(path.join(outDir, "items.other.spec.json"), JSON.stringify(spec("items.other", ["Save"])));
        return { failed: [{ id: "items.open", error: "locator.fill: Timeout 30000ms exceeded.\n  waiting for getByRole('textbox', { name: 'Start date' })" }] };
      },
    });
    expect(out.changes).toEqual([{ kind: "journey-broken", spec: "items.open", error: "locator.fill: Timeout 30000ms exceeded." }]);
    expect(out.report.text).toContain('the journey "items.open" no longer runs on the changed web');
    expect(out.report.text).toContain("locator.fill: Timeout 30000ms exceeded.");
    expect(out.tasks.map((t) => t.id)).toEqual(["items-delta-typescript-items"]);
  });

  it("records every journey twice and proposes only what both recordings agree on; a journey whose two recordings differ is flagged as unstable and not proposed", async () => {
    const w = world();
    let pass = 0;
    const out = await runSync({
      slice: "items", dir: w.dir, beforeRoot: w.before, afterRoot: w.before, specsDir: w.specsDir, proposedDir: path.join(w.dir, "specs-proposed"),
      journeys: w.journeys, screens: w.screens, targets: ["typescript"], webRoot: w.before,
      record: async (journeys, outDir) => {
        pass++;
        mkdirSync(outDir, { recursive: true });
        for (const j of journeys) {
          // items.other is steady; items.open shows a toast the first time only
          const buttons = j.id === "items.open" && pass === 1 ? ["Save", "Saved!"] : ["Save"];
          writeFileSync(path.join(outDir, `${j.id}.spec.json`), JSON.stringify(spec(j.id, buttons)));
        }
      },
    });
    expect(pass).toBe(2);
    expect(out.changes).toEqual([{ kind: "journey-unstable", spec: "items.open" }]);
    expect(existsSync(path.join(w.dir, "specs-proposed/items.open.spec.json"))).toBe(false);
    expect(existsSync(path.join(w.dir, "specs-proposed/items.other.spec.json"))).toBe(true);
    expect(existsSync(path.join(w.dir, "specs-proposed-second"))).toBe(false);
    expect(out.report.text).toContain('"items.open" recorded differently twice');
  });

  it("with repeat 1 records once, as before", async () => {
    const w = world();
    let pass = 0;
    await runSync({
      slice: "items", dir: w.dir, beforeRoot: w.before, afterRoot: w.before, specsDir: w.specsDir, proposedDir: path.join(w.dir, "specs-proposed"),
      journeys: w.journeys, screens: w.screens, targets: ["typescript"], webRoot: w.before, repeat: 1,
      record: async (journeys, outDir) => { pass++; mkdirSync(outDir, { recursive: true }); for (const j of journeys) writeFileSync(path.join(outDir, `${j.id}.spec.json`), JSON.stringify(spec(j.id, ["Save"]))); },
    });
    expect(pass).toBe(1);
  });
});
