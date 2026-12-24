import { z } from "zod";
import { presentationSchema, traceSchema } from "./trace";

/**
 * The shared action vocabulary. Every target executes these the same way, by accessibility role and name,
 * never by CSS selector or view id.
 */
export const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), route: z.string() }),
  /** `within` narrows to the row whose accessible name contains this text. */
  z.object({ kind: z.literal("tap"), role: z.string(), name: z.string(), within: z.string().optional(), nth: z.number().int().optional() }),
  z.object({ kind: z.literal("fill"), role: z.string(), name: z.string(), value: z.string(), nth: z.number().int().optional() }),
  /** Choose an option of a dropdown by its visible label. */
  z.object({ kind: z.literal("select"), role: z.string(), name: z.string(), value: z.string(), nth: z.number().int().optional() }),
]);
export type Action = z.infer<typeof actionSchema>;

export function describeAction(a: Action): string {
  switch (a.kind) {
    case "open":
      return `open ${a.route}`;
    case "tap":
      return `tap ${a.role} '${a.name}'${a.nth !== undefined ? ` #${a.nth}` : ""}${a.within ? ` in '${a.within}'` : ""}`;
    case "fill":
      return `fill ${a.role} '${a.name}'${a.nth !== undefined ? ` #${a.nth}` : ""} with '${a.value}'`;
    case "select":
      return `select ${a.role} '${a.name}'${a.nth !== undefined ? ` #${a.nth}` : ""} = '${a.value}'`;
  }
}

/** A step of a journey. `until` is the web observer's readiness hint; headless mobile ignores it. */
export const stepDefSchema = z.object({
  do: actionSchema,
  until: z.object({ role: z.string(), name: z.string() }).optional(),
});
export type StepDef = z.infer<typeof stepDefSchema>;

export const specSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  given: z.object({
    /** Which fixture set the journey runs against. */
    fixture: z.string(),
    /** The frozen instant, on both sides. */
    now: z.string(),
    /** Fixture token of the signed-in user. */
    as: z.string(),
  }),
  when: z.array(stepDefSchema),
  /** The expected observations: what the web app did. */
  then: traceSchema,
  /** Fixture values shown on the web page; the mobile payload must carry every one (T0). */
  dynamic: z.array(z.string()),
  /** Made-up outside services (by name) this journey called while it was recorded: what it shows may come from the stand-in, not the real service. */
  standIns: z.array(z.string()).optional(),
  /** How each step's page looked beyond what is compared (outside links, pictures, line breaks), one entry per step of `then`. Not part of what a person approves. */
  presentation: z.array(presentationSchema).optional(),
});
export type Spec = z.infer<typeof specSchema>;
