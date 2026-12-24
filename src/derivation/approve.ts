import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readDecisions } from "./decision-log";

/** Who the record names when specs are approved by default (nobody typed a name). It is not a person: a person's own approval still needs a real name. */
export const AUTO_APPROVER = "automatic (approve by default)";

export type Approved = { approved: string[]; skipped: { id: string; reason: string }[] };

export const checkName = (name: string): string => {
  const by = name.trim();
  if (by.length < 3 || !/\s|[a-z]{3}/i.test(by)) throw new Error("Approving needs the name of a real person.");
  return by;
};

/**
 * A named person approves the specs Start proposed for a slice. Each approved spec is copied to the slice's specs/ folder (the proposals
 * stay), the journey is recorded in journeys.json with who approved it and when, and a line goes to approvals.log.
 */
/** True while the approved copy of a spec says the same as the current proposal (what it does and what it shows). */
function sameAsApproved(dir: string, id: string): boolean {
  try {
    const a = JSON.parse(readFileSync(path.join(dir, "specs", `${id}.spec.json`), "utf8")) as { when?: unknown; then?: unknown };
    const p = JSON.parse(readFileSync(path.join(dir, "specs-proposed", `${id}.spec.json`), "utf8")) as { when?: unknown; then?: unknown };
    return JSON.stringify([a.when, a.then]) === JSON.stringify([p.when, p.then]);
  } catch { return true; /* an unreadable or missing copy is not a change someone could review */ }
}

export function approveSlice(o: { home: string; slice: string; by: string; ids?: string[]; now?: Date; /** Approving by default: no person's name, the record says "automatic". */ auto?: boolean }): Approved {
  const by = o.auto ? AUTO_APPROVER : checkName(o.by);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(o.slice)) throw new Error("That is not a slice name.");
  const dir = path.join(path.resolve(o.home), "slices", o.slice), from = path.join(dir, "specs-proposed");
  const proposed = existsSync(from) ? readdirSync(from).filter((f) => f.endsWith(".spec.json")).map((f) => f.slice(0, -".spec.json".length)).sort() : [];
  if (!proposed.length) throw new Error(`There are no proposed specs for ${o.slice}.`);
  const at = (o.now ?? new Date()).toISOString();
  const journeysFile = path.join(dir, "journeys.json");
  const have: { id: string }[] = existsSync(journeysFile) ? JSON.parse(readFileSync(journeysFile, "utf8")) : [];
  const proposedJourneys: { id: string }[] = existsSync(path.join(dir, "journeys-proposed.json")) ? JSON.parse(readFileSync(path.join(dir, "journeys-proposed.json"), "utf8")) : [];
  const out: Approved = { approved: [], skipped: [] };
  const want = o.ids ?? proposed;
  mkdirSync(path.join(dir, "specs"), { recursive: true });
  for (const id of want) {
    if (!proposed.includes(id)) { out.skipped.push({ id, reason: "no proposed spec with that id" }); continue; }
    const prior = have.findIndex((j) => j.id === id);
    if (prior >= 0 && sameAsApproved(dir, id)) continue;
    // Approved before, but re-recorded differently since: this approval replaces the old one (the old line stays in approvals.log).
    if (prior >= 0) have.splice(prior, 1);
    const spec = JSON.parse(readFileSync(path.join(from, `${id}.spec.json`), "utf8")) as { standIns?: string[] };
    copyFileSync(path.join(from, `${id}.spec.json`), path.join(dir, "specs", `${id}.spec.json`));
    have.push({ ...(proposedJourneys.find((j) => j.id === id) ?? { id }), approvedBy: by, approvedAt: at } as { id: string });
    appendFileSync(path.join(dir, "approvals.log"), JSON.stringify({ spec: id, approvedBy: by, at, ...(spec.standIns?.length ? { standIns: spec.standIns } : {}) }) + "\n");
    out.approved.push(id);
  }
  writeFileSync(journeysFile, JSON.stringify(have, null, 2) + "\n");
  return out;
}

export type ProposedSpec = {
  id: string; opens?: string; steps?: number; /** Words the first screen shows, so a person can tell what the journey checks. */ shows?: string[];
  /** Who the journey signs in as. */ as?: string;
  /** The journey step by step in plain words: what is done, where it goes, how many requests it makes and what the screen shows. */ outline?: { action: string; goesTo?: string; requests: number; shows: string[] }[];
  /** Set when the spec was approved but has been re-recorded differently since: it waits for a new decision. */ changedSince?: { by: string; at: string };
  /** The person's latest decision on this spec, and what they wrote. */ decision?: "build" | "skip" | "change"; comment?: string;
  standIns?: string[]; /** The first screen is an error page (a crash, "Application error"), so approving it would teach the phone to copy a failure. */ looksBroken?: true; approved: boolean; approvedBy?: string; approvedAt?: string; unreadable?: true;
};
type Node = { role?: string; name?: string; children?: Node[] };
const BROKEN = /runtime error|application error|internal server error|this page could not be found|unhandled/i;
const words = (ns: Node[], out: string[] = []): string[] => {
  for (const n of ns) { if (n.name && /^(heading|paragraph|text)$/.test(n.role ?? "")) out.push(n.name); if (n.children) words(n.children, out); }
  return out;
};

/** What waits for approval, slice by slice, and what has been approved already. */
export function readProposals(home: string): { slice: string; specs: ProposedSpec[] }[] {
  const root = path.join(path.resolve(home), "slices");
  if (!existsSync(root)) return [];
  const out: { slice: string; specs: ProposedSpec[] }[] = [];
  for (const slice of readdirSync(root).sort()) {
    const from = path.join(root, slice, "specs-proposed");
    if (!existsSync(from)) continue;
    let done: { id: string; approvedBy?: string; approvedAt?: string }[] = [];
    try { done = JSON.parse(readFileSync(path.join(root, slice, "journeys.json"), "utf8")); } catch { /* none approved yet */ }
    const specs: ProposedSpec[] = [];
    const decided = readDecisions(home, slice);
    for (const f of readdirSync(from).filter((x) => x.endsWith(".spec.json")).sort()) {
      const id = f.slice(0, -".spec.json".length), a = done.find((d) => d.id === id);
      const changed = !!a && !sameAsApproved(path.join(root, slice), id);
      const base = { approved: !!a && !changed, ...(changed ? { changedSince: { by: a?.approvedBy ?? "someone", at: a?.approvedAt ?? "" } } : {}), ...(a?.approvedBy && !changed ? { approvedBy: a.approvedBy } : {}), ...(a?.approvedAt && !changed ? { approvedAt: a.approvedAt } : {}) };
      try {
        const s = JSON.parse(readFileSync(path.join(from, f), "utf8")) as { given?: { as?: string }; when?: { do?: { kind?: string; route?: string } }[]; then?: { steps?: { action?: string; navigation?: string; requests?: unknown[]; semantic?: Node[] }[] }; standIns?: string[] };
        const outline = (s.then?.steps ?? []).map((st) => ({ action: st.action ?? "", goesTo: st.navigation && st.navigation !== "stay" ? st.navigation : undefined, requests: st.requests?.length ?? 0, shows: words(st.semantic ?? []).slice(0, 8) }));
        const dec = decided[id];
        const shows = words(s.then?.steps?.[0]?.semantic ?? []).slice(0, 6);
        const opens = s.when?.find((w) => w.do?.kind === "open")?.do?.route;
        const broken = BROKEN.test(words(s.then?.steps?.[0]?.semantic ?? []).concat((s.then?.steps?.[0]?.semantic ?? []).flatMap((n) => (n.role === "dialog" && n.name ? [n.name] : []))).join(" "));
        specs.push({ id, ...(opens ? { opens } : {}), ...(broken ? { looksBroken: true as const } : {}), steps: s.when?.length ?? 0, ...(s.given?.as ? { as: s.given.as } : {}), outline, ...(dec ? { decision: dec.decision, ...(dec.comment ? { comment: dec.comment } : {}) } : {}), ...(shows.length ? { shows } : {}), ...(s.standIns?.length ? { standIns: s.standIns } : {}), ...base });
      } catch { specs.push({ id, unreadable: true, ...base }); }
    }
    if (specs.length) out.push({ slice, specs });
  }
  return out;
}

/** Approves everything waiting, in every slice, under one name. A blank name approves nothing. */
export function approveAll(o: { home: string; by: string; now?: Date }): { bySlice: Record<string, string[]>; approved: number } {
  const by = checkName(o.by);
  const bySlice: Record<string, string[]> = {}; let approved = 0;
  for (const s of readProposals(o.home)) {
    if (!s.specs.some((x) => !x.approved)) continue;
    const r = approveSlice({ home: o.home, slice: s.slice, by, ...(o.now ? { now: o.now } : {}) });
    if (r.approved.length) { bySlice[s.slice] = r.approved; approved += r.approved.length; }
  }
  return { bySlice, approved };
}

/**
 * Approve by default: everything that waits is approved under the automatic name, so nobody has to type a name or press a button.
 * Three things still wait for a person: a recording of an error page (approving it would teach the phone to copy a failure), a spec a
 * person has already said "skip" or "change" about, and a spec that cannot be read. An approval a person made stays as it was.
 */
export function autoApprove(o: { home: string; now?: Date }): { approved: number; bySlice: Record<string, string[]>; heldBack: { slice: string; id: string; reason: string }[] } {
  const bySlice: Record<string, string[]> = {}, heldBack: { slice: string; id: string; reason: string }[] = [];
  let approved = 0;
  for (const s of readProposals(o.home)) {
    const ids: string[] = [];
    for (const x of s.specs) {
      if (x.approved) continue;
      if (x.looksBroken) { heldBack.push({ slice: s.slice, id: x.id, reason: "it recorded an error page, so approving it would teach the phone to copy a failure" }); continue; }
      if (x.decision === "skip" || x.decision === "change") { heldBack.push({ slice: s.slice, id: x.id, reason: x.decision === "skip" ? "a person chose to skip it" : "a person asked for a change" }); continue; }
      if ((x as { unreadable?: boolean }).unreadable) { heldBack.push({ slice: s.slice, id: x.id, reason: "its file could not be read" }); continue; }
      ids.push(x.id);
    }
    if (!ids.length) continue;
    const r = approveSlice({ home: o.home, slice: s.slice, by: AUTO_APPROVER, auto: true, ids, ...(o.now ? { now: o.now } : {}) });
    if (r.approved.length) { bySlice[s.slice] = r.approved; approved += r.approved.length; }
  }
  return { approved, bySlice, heldBack };
}
