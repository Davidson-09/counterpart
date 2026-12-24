export type RatchetProblem = { id: string; kind: "unexpected-pass" | "regression" };

/**
 * Strict xfail. A spec on the known-failure list must stay red; the moment it goes green it has to be removed
 * from the list, so progress is locked in. A red spec that is not on the list is a regression.
 */
export function ratchet(results: { id: string; green: boolean }[], knownFailures: string[]): RatchetProblem[] {
  const known = new Set(knownFailures);
  const out: RatchetProblem[] = [];
  for (const r of results) {
    if (r.green && known.has(r.id)) out.push({ id: r.id, kind: "unexpected-pass" });
    if (!r.green && !known.has(r.id)) out.push({ id: r.id, kind: "regression" });
  }
  return out;
}
