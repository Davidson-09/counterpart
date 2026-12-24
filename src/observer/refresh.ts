import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { specSchema, type Spec } from "../spec";
import type { Presentation, Trace } from "../trace";

export type Observed = { trace: Trace; presentation: Presentation[] };
export type Refreshed = { updated: string[]; skipped: { id: string; reason: string }[] };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hasAny = (p: Presentation[]) => p.some((x) => Object.keys(x).length > 0);

/**
 * Adds how each page looked (outside links, pictures, line breaks) to specs recorded before that was kept. It replays
 * the journey on the web app; only when the page still looks exactly as recorded does it write, and it writes only the
 * `presentation` list, so what a person approved (`when` and `then`) is the same bytes as before.
 */
export async function refreshPresentation(o: {
  home: string;
  observe: (spec: Spec) => Promise<Observed>;
  slice?: string;
  /** Other folders that hold a copy of a slice's specs (the build's own copy), updated the same way. */
  extraDirs?: (slice: string) => string[];
}): Promise<Refreshed> {
  const out: Refreshed = { updated: [], skipped: [] };
  const root = path.join(path.resolve(o.home), "slices");
  const slices = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
  for (const slice of slices) {
    if (o.slice && o.slice !== slice) continue;
    const dirs = [path.join(root, slice, "specs"), path.join(root, slice, "specs-proposed"), ...(o.extraDirs?.(slice) ?? [])].filter((d) => existsSync(d));
    const ids = [...new Set(dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".spec.json")).map((f) => f.slice(0, -".spec.json".length))))].sort();
    for (const id of ids) {
      const label = `${slice}/${id}`;
      const files = dirs.map((d) => path.join(d, `${id}.spec.json`)).filter((f) => existsSync(f));
      // The same journey is replayed once; copies that were re-recorded differently since are looked at on their own.
      const cache = new Map<string, Observed | Error>();
      let wrote = false;
      const skip = (reason: string) => { if (!out.skipped.some((x) => x.id === label && x.reason === reason)) out.skipped.push({ id: label, reason }); };
      for (const file of files) {
        let raw: Record<string, unknown>;
        let spec: Spec;
        try { raw = JSON.parse(readFileSync(file, "utf8")); spec = specSchema.parse(raw); } catch { skip("the spec could not be read"); continue; }
        const key = JSON.stringify([spec.given.as, spec.when, spec.then]);
        if (!cache.has(key)) cache.set(key, await o.observe(spec).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))));
        const seen = cache.get(key)!;
        if (seen instanceof Error) { skip(`it could not be replayed: ${seen.message.split("\n")[0]}`); continue; }
        const matches = seen.trace.steps.length === spec.then.steps.length && seen.trace.steps.every((s, i) => same(s.semantic, spec.then.steps[i]!.semantic));
        if (!matches) { skip("the page no longer looks like it did when this was recorded (it has changed), so nothing was added"); continue; }
        if (!hasAny(seen.presentation)) continue;
        writeFileSync(file, JSON.stringify({ ...raw, presentation: seen.presentation }, null, 2) + "\n");
        wrote = true;
      }
      if (wrote) out.updated.push(label);
    }
  }
  return out;
}
