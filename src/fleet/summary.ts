import type { GateReport } from "../gates/run";
import type { RunRecord } from "./metrics";

export type ParityChange = { turnedGreen: string[]; stillRed: string[]; regressed: string[]; newSpecs: string[] };

/** What a branch did to parity, from the gate reports before and after it. */
export function parityChange(before: GateReport, after: GateReport): ParityChange {
  const was = new Map(before.specs.map((s) => [s.id, s.green]));
  const out: ParityChange = { turnedGreen: [], stillRed: [], regressed: [], newSpecs: [] };
  for (const s of after.specs) {
    if (!was.has(s.id)) out.newSpecs.push(s.id);
    else if (!was.get(s.id) && s.green) out.turnedGreen.push(s.id);
    else if (!was.get(s.id) && !s.green) out.stillRed.push(s.id);
    else if (was.get(s.id) && !s.green) out.regressed.push(s.id);
  }
  return out;
}

export type SummaryInput = {
  title: string;
  change: ParityChange;
  after: GateReport;
  mutation?: { score: number; tested: number; survivors: { operator: string; line: number; description: string }[] };
  run?: RunRecord;
};

const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "- none");

/** A short note for the human reviewer. Problems come first. */
export function renderSummary(s: SummaryInput): string {
  const warnings: string[] = [];
  if (s.change.regressed.length) warnings.push(`## Regressed (was green, now red)\n${list(s.change.regressed)}`);
  if (s.after.typecheck.length) warnings.push(`## Does not compile\n${list(s.after.typecheck)}`);
  if (s.after.lint.length) warnings.push(`## Architecture rules broken\n${list(s.after.lint.map((v) => `${v.file}:${v.line} ${v.rule}`))}`);
  if (s.after.ledger.pending.length) warnings.push(`## Differences waiting for a ruling\n${list(s.after.ledger.pending)}\n(${s.after.ledger.pending.length} waiting for a ruling: these stay red until a human approves or the code changes.)`);
  if (s.after.ledger.stale.length) warnings.push(`## Stale rulings (remove them)\n${list(s.after.ledger.stale)}`);
  const body = [
    `# ${s.title}`,
    ...warnings,
    `## Turned green\n${list(s.change.turnedGreen)}`,
    ...(s.change.newSpecs.length ? [`## New specs\n${list(s.change.newSpecs)}`] : []),
    ...(s.change.stillRed.length ? [`## Still red\n${list(s.change.stillRed)}`] : []),
  ];
  if (s.mutation) {
    body.push(
      `## Mutation gate\n${(s.mutation.score * 100).toFixed(0)}% of ${s.mutation.tested} planted mistakes were caught.` +
        (s.mutation.survivors.length ? `\nSurvivors to read:\n${list(s.mutation.survivors.map((m) => `line ${m.line} [${m.operator}] ${m.description}`))}` : ""),
    );
  }
  if (s.run) {
    body.push(
      `## Cost\nAttempts: ${s.run.attempts} · tokens: ${s.run.tokens.toLocaleString("en-US")} · time: ${(s.run.durationMs / 60_000).toFixed(1)} min · human edits: ${s.run.humanEdits}`,
    );
  }
  return body.join("\n\n") + "\n";
}
