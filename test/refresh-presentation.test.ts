import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { refreshPresentation } from "../src/observer/refresh";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rp-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const spec = (id: string, name = "Hello") => ({
  version: 1, id, given: { fixture: "f", now: "2027-01-01T00:00:00Z", as: "ada" },
  when: [{ do: { kind: "open", route: "/" } }],
  then: { version: 1, id, steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "heading", name }] }] },
  dynamic: [],
});
const put = (d: string, s: ReturnType<typeof spec>) => { mkdirSync(d, { recursive: true }); writeFileSync(path.join(d, `${s.id}.spec.json`), JSON.stringify(s, null, 2) + "\n"); };
const read = (d: string, id: string) => JSON.parse(readFileSync(path.join(d, `${id}.spec.json`), "utf8"));

describe("refreshing how pages looked, without changing what was approved", () => {
  const observe = (name: string) => async () => ({
    trace: { version: 1 as const, id: "x", steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "heading", name }] }] },
    presentation: [{ links: [{ name: "Docs", href: "https://docs.example/" }] }],
  });

  it("adds the details to the proposed and the approved copy, and to any other folder it is told about, leaving when/then byte for byte", async () => {
    const home = tmp(), extra = tmp();
    const s = spec("root.open.1");
    put(path.join(home, "slices", "home", "specs"), s);
    put(path.join(home, "slices", "home", "specs-proposed"), s);
    put(extra, s);
    const before = JSON.stringify([s.when, s.then]);
    const r = await refreshPresentation({ home, observe: observe("Hello"), extraDirs: (slice) => (slice === "home" ? [extra] : []) });
    expect(r.updated.sort()).toEqual(["home/root.open.1"]);
    for (const d of [path.join(home, "slices", "home", "specs"), path.join(home, "slices", "home", "specs-proposed"), extra]) {
      const out = read(d, "root.open.1");
      expect(out.presentation).toEqual([{ links: [{ name: "Docs", href: "https://docs.example/" }] }]);
      expect(JSON.stringify([out.when, out.then])).toBe(before);
    }
  });

  it("skips a journey whose page no longer looks like what was recorded, and says why, and leaves it alone", async () => {
    const home = tmp();
    const d = path.join(home, "slices", "home", "specs");
    put(d, spec("root.open.1"));
    const bytes = readFileSync(path.join(d, "root.open.1.spec.json"), "utf8");
    const r = await refreshPresentation({ home, observe: observe("Something else now") });
    expect(r.updated).toEqual([]);
    expect(r.skipped).toEqual([{ id: "home/root.open.1", reason: expect.stringMatching(/no longer|changed/i) }]);
    expect(readFileSync(path.join(d, "root.open.1.spec.json"), "utf8")).toBe(bytes);
  });

  it("writes nothing for a page that has nothing to add, and can be limited to one slice", async () => {
    const home = tmp();
    put(path.join(home, "slices", "home", "specs"), spec("a.1"));
    put(path.join(home, "slices", "other", "specs"), spec("b.1"));
    const empty = async () => ({ trace: { version: 1 as const, id: "x", steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "heading", name: "Hello" }] }] }, presentation: [{}] });
    const r = await refreshPresentation({ home, observe: empty, slice: "home" });
    expect(r.updated).toEqual([]);
    expect(read(path.join(home, "slices", "home", "specs"), "a.1").presentation).toBeUndefined();
    const seen: string[] = [];
    await refreshPresentation({ home, observe: async (s) => { seen.push(s.id); return observe("Hello")(); }, slice: "other" });
    expect(seen).toEqual(["b.1"]);
  });
});
