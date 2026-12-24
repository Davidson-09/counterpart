import type { StepDef } from "./spec";

/** One recorded user journey: who signs in and the steps they take. */
export type Journey = { id: string; as: string; steps: StepDef[] };

/** Body fields the differ ignores: server-generated timestamps. */
export const MASK = ["created_at", "updated_at", "submitted_at", "completed_at"];
