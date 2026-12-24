import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { inventory } from "../lens/inventory";

export type Coverage = {
  covered: string[];
  /** Reached by a screen, not in the contract, with a recorded reason. */
  excused: string[];
  /** Reached by a screen and neither in the contract nor excused. */
  missing: string[];
  /** Operations naming an action no screen of the slice reaches. */
  unknownSources: string[];
  staleExcuses: string[];
};

/** Compare the server actions a slice's screens reach with the operations its contract offers. */
export function contractCoverage(webRoot: string, routes: string[], contract: any, excuses: Record<string, string> = {}): Coverage {
  const reached = new Set(inventory(webRoot, { routes }).flatMap((s) => [...s.actions, ...s.reads].map((a) => `${a.file}#${a.name}`)));
  const sources = new Set<string>(
    Object.values<any>(contract.paths).flatMap((item) => Object.values<any>(item).flatMap((o) => [o["x-source"], ...(o["x-also"] ?? [])]).filter(Boolean)),
  );
  const sorted = (xs: Iterable<string>) => [...xs].sort();
  return {
    covered: sorted([...reached].filter((a) => sources.has(a))),
    excused: sorted([...reached].filter((a) => !sources.has(a) && a in excuses)),
    missing: sorted([...reached].filter((a) => !sources.has(a) && !(a in excuses))),
    unknownSources: sorted([...sources].filter((a) => !reached.has(a))),
    staleExcuses: sorted(Object.keys(excuses).filter((a) => !reached.has(a) || sources.has(a))),
  };
}

/** The routes a slice implements: the patterns its checkpoint screens declare. */
export function screenRoutes(checkpointsDir: string): string[] {
  const files = (readdirSync(checkpointsDir, { recursive: true }) as string[]).filter((f) => /src[\\/]screens[\\/].+\.ts$/.test(f));
  const found = files.flatMap((f) => [...readFileSync(path.join(checkpointsDir, f), "utf8").matchAll(/\bpattern:\s*"([^"]+)"/g)].map((m) => m[1]!));
  return [...new Set(found)].sort();
}
