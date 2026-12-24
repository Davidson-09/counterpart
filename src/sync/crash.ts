import { z } from "zod";
import type { PlanTask } from "../planner/plan";
import { actionSchema, describeAction, type StepDef } from "../spec";

/**
 * A crash report from a phone: where it happened, who was signed in (a fixture token here; in a real report a role and a
 * seeded user), the last things the person did, and the error. The stack is kept in the report file but never copied into a task.
 */
export const crashReportSchema = z.object({
  id: z.string().min(1),
  target: z.enum(["typescript", "kotlin"]),
  route: z.string().startsWith("/"),
  as: z.string(),
  breadcrumbs: z.array(actionSchema.refine((a) => a.kind !== "open", "an open is implied by the route")),
  error: z.object({ message: z.string(), stack: z.string().optional() }),
  at: z.string(),
});
export type CrashReport = z.infer<typeof crashReportSchema>;

export type CrashJourney = { id: string; as: string; steps: StepDef[] };

/** The journey that replays what the person did, so the web can show what should have happened. */
export function crashJourney(r: CrashReport): CrashJourney {
  return { id: `crash.${r.id}`, as: r.as, steps: [{ do: { kind: "open", route: r.route } }, ...r.breadcrumbs.map((b) => ({ do: b }))] };
}

export function crashTask(r: CrashReport, c: { slice: string; screenFile: string; gateCommand: string; webRoot: string }): PlanTask {
  const steps = [`open ${r.route}`, ...r.breadcrumbs.map(describeAction)];
  return {
    id: `${c.slice}-crash-${r.id}`,
    title: `${c.slice}: fix the crash on ${r.route} (${r.target})`,
    paths: [c.screenFile],
    specs: [`crash.${r.id}`],
    brief: [
      `The ${r.target === "kotlin" ? "Kotlin" : "TypeScript"} screen for ${r.route} in the "${c.slice}" slice crashed on a phone. Fix the crash by changing the existing screen; do not rewrite it.`,
      ``,
      `Error: ${r.error.message}`,
      `What the person did, in order:`,
      ...steps.map((s, i) => `  ${i + 1}. ${s}`),
      ``,
      `The spec "crash.${r.id}" replays exactly those steps and holds what the web app does (reference: ${c.webRoot}). It crashes now, so it is red. Write only this file: ${c.screenFile}.`,
      `Run \`${c.gateCommand}\` and make that spec go green without breaking the others. Do not change any spec or gate. If the cause is not in the screen, say so in your report. Stop after 6 runs.`,
    ].join("\n"),
  };
}
