import { pathsOverlap, screenFileName, type PlanTask } from "../planner/plan";
import type { DriftItem } from "./drift";

export type DeltaContext = { slice: string; dir: string; webRoot: string; targets: ("typescript" | "kotlin")[] };

const pascal = (name: string) => name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
const gate = (slice: string, t: "typescript" | "kotlin") => `npx tsx scripts/gates.ts ${slice}${t === "kotlin" ? " --target kotlin" : ""}`;

function brief(c: DeltaContext, it: DriftItem, target: "typescript" | "kotlin", file: string, specs: string[]): string {
  const lang = target === "kotlin" ? "Kotlin" : "TypeScript";
  const fresh = !!it.newScreen;
  return [
    fresh
      ? `Write a new screen (${lang}) for the web route ${it.route} in the "${c.slice}" slice. The web app gained this route; the phone has no screen for it.`
      : `The web app changed under the existing ${lang} screen for ${it.route} in the "${c.slice}" slice. Change the existing screen to follow it; do not rewrite it from scratch.`,
    ``,
    `What changed on the web:`,
    ...it.reasons.map((r) => `  - ${r}`),
    ``,
    `Reference (the web is the truth): ${c.webRoot} (read the route's page and what it imports). Write only this file: ${file}. Other agents own the other files.`,
    `Specs for this route (recorded again from the changed web app; they count once a person has approved them): ${specs.join(", ") || "none yet"}.`,
    `Run \`${gate(c.slice, target)}\` to see which nodes differ; fix and re-run. Stop after 6 runs and report what blocks you.`,
    ``,
    `The screen rules still apply (ARCHITECTURE.md in the rig, enforced by the gates). Do not weaken a spec or a gate. If the phone API (the contract) lacks something the change needs, say so in your report instead of working around it.`,
  ].join("\n");
}

/** Board tasks for only the screens a change touches: one per screen file per target. A retired route gets none; a person removes it. */
export function planDelta(items: DriftItem[], c: DeltaContext): PlanTask[] {
  const tasks: PlanTask[] = [];
  for (const it of items) {
    if (it.retire) continue;
    const name = screenFileName(it.route);
    const specs = [...new Set([...it.specsToReRecord, ...((it.specChanges ?? []) as { spec: string }[]).map((c) => c.spec)])];
    for (const target of c.targets) {
      let file = it.screens.find((s) => s.target === target)?.file;
      if (!file && it.newScreen) file = target === "kotlin" ? `${c.dir}/checkpoints-kotlin/${name}/src/screens/${pascal(name)}.kt` : `${c.dir}/checkpoints/${name}/src/screens/${name}.ts`;
      if (!file) continue;
      tasks.push({ id: `${c.slice}-delta-${target}-${name}`, title: `${c.slice}: follow the web change on ${it.route} (${target})`, paths: [file], specs, brief: brief(c, it, target, file, specs) });
    }
  }
  for (const a of tasks) for (const b of tasks) if (a !== b) for (const p of a.paths) for (const q of b.paths) if (pathsOverlap(p, q)) throw new Error(`delta plan has overlapping paths: ${a.id} ${p} and ${b.id} ${q}`);
  return tasks;
}
