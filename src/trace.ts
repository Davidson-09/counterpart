import { z } from "zod";

/**
 * A node of the accessibility tree, as observed on web (Playwright aria snapshot)
 * or on mobile (ViewModel snapshot()). Both targets emit this shape.
 */
export type SemNode = {
  role: string;
  name?: string;
  value?: string;
  children?: SemNode[];
};

export const semNodeSchema: z.ZodType<SemNode> = z.lazy(() =>
  z.object({
    role: z.string(),
    name: z.string().optional(),
    value: z.string().optional(),
    children: z.array(semNodeSchema).optional(),
  }),
);

/**
 * What a phone needs to draw a page the way the web does, kept apart from the compared tree so that a person's
 * approval of a spec is about behaviour only: where outside links go, the pictures (drawn as svg, or by address),
 * and the lines of text blocks that the page breaks itself (a terminal, an address).
 */
export const presentationSchema = z.object({
  links: z.array(z.object({ name: z.string(), href: z.string() })).optional(),
  /** In the order the page lists its pictures (the `img` items of the tree, top to bottom). */
  media: z.array(z.object({ svg: z.string().optional(), src: z.string().optional(), alt: z.string().optional(), width: z.number().optional(), height: z.number().optional(), /** The small coloured square the picture sits in (a white icon on an orange badge), so it is not drawn on the page colour. */ box: z.object({ width: z.number(), height: z.number(), background: z.string(), radius: z.number() }).optional() })).optional(),
  lines: z.array(z.object({ text: z.string(), lines: z.array(z.string()) })).optional(),
});
export type Presentation = z.infer<typeof presentationSchema>;

/** One outbound call, identified by a stable operation name, not a URL. */
export const requestSchema = z.object({
  op: z.string(),
  body: z.unknown().optional(),
});

/** What was observed after one user action. */
export const stepSchema = z.object({
  /** Human-readable, target-neutral description of the action. Must match across targets. */
  action: z.string(),
  /** Route after the action, or "stay". */
  navigation: z.string(),
  /** Requests made since the previous step. Unordered. */
  requests: z.array(requestSchema),
  semantic: z.array(semNodeSchema),
  /** Text this step put on the clipboard, in order. Left out when nothing was copied, so older traces read the same. */
  copied: z.array(z.string()).optional(),
});

export const traceSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  steps: z.array(stepSchema),
});

export type Request = z.infer<typeof requestSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Trace = z.infer<typeof traceSchema>;

export function parseTrace(input: unknown): Trace {
  return traceSchema.parse(input);
}
