import type { Page } from "@playwright/test";
import type { Journey } from "../journey";
import { mainContent, parseAria } from "../observer/aria";
import { installClipboardRecorder, takeCopied } from "../observer/clipboard";
import { observeOnWeb, perform, referenceTarget, settle, snapshotMain, type ObserveTarget } from "../observer/record";
import type { Action, StepDef } from "../spec";
import type { SemNode } from "../trace";
import type { Reference } from "../web/harness";

export type ProposalKind = "open" | "tab" | "navigate" | "reveal" | "copy" | "form-valid" | "form-blocked" | "form-edge";
export type Proposal = { journey: Journey; kind: ProposalKind; why: string; mutating: boolean };
export type ExploreOptions = { as: string; start: string[]; maxJourneys?: number; maxRoutes?: number; maxPerRoute?: number };
export type ExploreResult = { proposals: Proposal[]; dropped: { id: string; reason: string }[] };

type El = { role: string; name: string; nth: number; row?: string };
type Info = { type: string; min: string; max: string; required: boolean; tag: string; options: string[]; locked: boolean };

const WRITES = /submit|save|send|apply|create|update|approve|reject|confirm|delete|remove|cancel/i;
/** Buttons that only put the screen back the way it was. */
const DISMISS = /^(close|cancel|dismiss|back)$/i;
const elKey = (e: El) => `${e.role}\u0000${e.name}\u0000${e.row ?? ""}`;
const FILLABLE = new Set(["textbox", "spinbutton", "searchbox", "combobox"]);
const INTERESTING = new Set(["tab", "link", "button", ...FILLABLE]);
const PRIORITY: ProposalKind[] = ["open", "tab", "navigate", "reveal", "copy", "form-valid", "form-blocked", "form-edge"];

/** Elements a user could act on, in document order, with the row each sits in and its index among same-named ones. */
export function collect(tree: SemNode[]): El[] {
  const seen = new Map<string, number>();
  const out: El[] = [];
  const walk = (ns: SemNode[], row?: string) => {
    for (const n of ns) {
      const here = n.role === "row" ? n.name : row;
      // A form field can lack an accessible name (an unlinked label); it is then reached as name "" by its index among those.
      if (INTERESTING.has(n.role) && (n.name || FILLABLE.has(n.role))) {
        const k = `${n.role}\u0000${n.name ?? ""}`;
        const nth = seen.get(k) ?? 0;
        seen.set(k, nth + 1);
        out.push({ role: n.role, name: n.name ?? "", nth, ...(row ? { row } : {}) });
      }
      if (n.children) walk(n.children, here);
    }
  };
  walk(tree);
  return out;
}

const slug = (s: string) => s.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "root";

type Seen = { tree: SemNode[]; path: string; hint?: { role: string; name: string } };

/** Replay steps on a fresh page and report what is there. The page is closed afterwards, so a probe can never leak into another. */
async function visit(ref: ObserveTarget, as: string, steps: StepDef[]): Promise<{ seen: Seen; els: El[]; infos: Map<string, Info>; copied: string[] } | null> {
  const { page, close } = await ref.openAs(as);
  try {
    await installClipboardRecorder(page);
    // What the last step copied: earlier steps only get the page into place.
    let copied: string[] = [];
    for (const s of steps) {
      await perform(page, ref.url, s.do);
      await settle(page, s.until).catch(() => undefined);
      copied = await takeCopied(page);
    }
    const tree = mainContent(parseAria(await snapshotMain(page, ref.region)));
    const els = collect(tree);
    const heading = firstHeading(tree);
    const infos = new Map<string, Info>();
    for (const e of els.filter((x) => FILLABLE.has(x.role))) {
      const loc = page.getByRole(e.role as any, { name: e.name, exact: true }).nth(e.nth);
      infos.set(`${e.role}\u0000${e.name}\u0000${e.nth}`, await loc.evaluate((el: any) => ({
        locked: !!el.readOnly || !!el.disabled, type: el.type ?? "", min: el.min ?? "", max: el.max ?? "", required: !!el.required, tag: el.tagName,
        options: el.tagName === "SELECT" ? [...el.options].filter((o: any) => !o.disabled && o.value !== "").map((o: any) => o.label) : [],
      })).catch(() => ({ type: "", min: "", max: "", required: false, tag: "", options: [], locked: false })));
    }
    return { seen: { tree, path: new URL(page.url()).pathname, ...(heading ? { hint: heading } : {}) }, els, infos, copied };
  } catch {
    return null;
  } finally {
    await close();
  }
}

const firstHeading = (tree: SemNode[]): { role: string; name: string } | undefined => {
  for (const n of tree) {
    if (n.role === "heading" && n.name) return { role: "heading", name: n.name };
    const c = n.children && firstHeading(n.children);
    if (c) return c;
  }
};

const treeKey = (t: SemNode[]) => JSON.stringify(t);

/** Explore the running app as one role and propose journeys. Nothing is kept unless it replays identically twice. */
export async function exploreAppDetailed(ref: Reference | ObserveTarget, o: ExploreOptions): Promise<ExploreResult> {
  const target = "drainWrites" in ref ? ref : referenceTarget(ref);
  const failures: ExploreResult["dropped"] = [];
  /** A page that fails to load is retried once (a dev server compiles routes on first hit) and then reported, never skipped silently. */
  const tryVisit = async (label: string, steps: StepDef[]) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const v = await visit(target, o.as, steps);
      if (v) return v;
    }
    failures.push({ id: label, reason: "could not load or act on this state after two attempts" });
    return null;
  };
  const maxJourneys = o.maxJourneys ?? 40;
  const maxPerRoute = o.maxPerRoute ?? 14;
  const candidates: Proposal[] = [];
  const routes = [...o.start];
  const visitedRoutes = new Set<string>();
  const visitedStates = new Set<string>();
  const revealed = new Set<string>();
  const counters = new Map<string, number>();
  const nextId = (base: string, kind: string) => {
    const k = `${base}.${kind}`;
    const n = (counters.get(k) ?? 0) + 1;
    counters.set(k, n);
    return `${k}.${n}`;
  };
  const mk = (base: string, kind: ProposalKind, steps: StepDef[], why: string, mutating = false): Proposal => ({
    journey: { id: nextId(base, kind), as: o.as, steps },
    kind,
    why,
    mutating,
  });

  const proposedForms = new Set<string>();
  // `known` holds what the state we came from already offered: only what a tap revealed is worth trying again.
  const exploreState = async (base: string, prefix: StepDef[], depth: number, known = new Set<string>()) => {
    const v = await tryVisit(`state after ${prefix.length} steps`, prefix);
    if (!v) return;
    const key = `${v.seen.path}\u0001${treeKey(v.seen.tree)}`;
    if (visitedStates.has(key)) return;
    visitedStates.add(key);
    let budget = maxPerRoute;
    const withHint = (a: Action, hint?: Seen["hint"]): StepDef => ({ do: a, ...(hint ? { until: hint } : {}) });

    // 1. tabs and other things to tap
    for (const e of v.els) {
      if (budget <= 0) break;
      if (e.role === "fillable" || FILLABLE.has(e.role)) continue;
      if (known.has(elKey(e)) || DISMISS.test(e.name)) continue;
      // A write button inside a row usually asks to confirm, and only the row makes it unambiguous. Elsewhere writes are form journeys. A link only goes somewhere, whatever it is called.
      if (e.role === "button" && !e.row && WRITES.test(e.name)) continue;
      // Rows repeat their buttons: once one row's button has revealed something, the other rows' show the same thing.
      const shape = `${base}\u0000${e.role}\u0000${e.name}`;
      if (e.row && revealed.has(shape)) continue;
      if (!e.row && v.els.filter((x) => x.role === e.role && x.name === e.name).length > 1) continue; // ambiguous without a row
      const tap: Action = { kind: "tap", role: e.role, name: e.name, ...(e.row ? { within: e.row } : {}) };
      const after = await tryVisit(`tap ${e.role} '${e.name}'`, [...prefix, withHint(tap)]);
      if (!after) continue;
      const moved = after.seen.path !== v.seen.path;
      const changed = treeKey(after.seen.tree) !== treeKey(v.seen.tree);
      const copies = after.copied.length > 0;
      if (!moved && !changed && !copies) continue; // does nothing the person can see or use
      const kind: ProposalKind = e.role === "tab" ? "tab" : moved ? "navigate" : changed ? "reveal" : "copy";
      const label = `${e.role} '${e.name}'${e.row ? ` in row '${e.row.slice(0, 40)}'` : ""}`;
      if (e.row && kind === "reveal") revealed.add(shape);
      candidates.push(mk(base, kind, [...prefix, withHint(tap, after.seen.hint)], moved ? `tapping ${label} goes to ${after.seen.path}` : changed ? `tapping ${label} changes what is on screen` : `tapping ${label} copies text to the clipboard`));
      budget--;
      if (moved && !visitedRoutes.has(after.seen.path) && routes.length < (o.maxRoutes ?? 6) + o.start.length) routes.push(after.seen.path);
      if (kind === "reveal" && depth < 1) await exploreState(`${base}-${slug(e.name)}`, [...prefix, withHint(tap, after.seen.hint)], depth + 1, new Set(v.els.map(elKey)));
    }

    // 2. forms: valid submit, submit with required fields empty, and out-of-range numbers
    const fillables = v.els.filter((e) => FILLABLE.has(e.role));
    const writes = v.els.filter((e) => e.role === "button" && !e.row && WRITES.test(e.name) && !DISMISS.test(e.name));
    const submit = writes.find((e) => !known.has(elKey(e))) ?? writes[0];
    const form = `${submit?.name}\u0000${fillables.map((e) => `${e.role}:${e.name}`).join(",")}`;
    // A confirm dialog has nothing to fill in: its new write button is the whole journey.
    if (!fillables.length && submit && depth > 0 && !known.has(elKey(submit)) && !proposedForms.has(form)) {
      proposedForms.add(form);
      candidates.push(mk(base, "form-valid", [...prefix, { do: { kind: "tap", role: "button", name: submit.name } }], `confirm with '${submit.name}'`, true));
    }
    if (fillables.length && submit && budget > 0 && !proposedForms.has(form)) {
      proposedForms.add(form);
      const infoOf = (e: El) => v.infos.get(`${e.role}\u0000${e.name}\u0000${e.nth}`)!;
      // Fields that share a name are one repeated control (take the first); unnamed fields are different fields (take all).
      const firsts = fillables.filter((e) => (e.nth === 0 || e.name === "") && !infoOf(e)?.locked);
      let dates = 0;
      const valid = (e: El): Action | null => {
        const i = infoOf(e);
        if (e.role === "combobox") return i.options.length ? { kind: "select", role: e.role, name: e.name, value: i.options[0]!, ...(e.nth ? { nth: e.nth } : {}) } : null;
        if (i.type === "number") {
          const lo = i.min !== "" ? Number(i.min) : 1;
          const hi = i.max !== "" ? Number(i.max) : lo + 9;
          return { kind: "fill", role: e.role, name: e.name, value: String(Math.min(Math.max(1, lo), hi)), nth: e.nth };
        }
        if (i.type === "date") return { kind: "fill", role: e.role, name: e.name, value: dates++ ? "2026-06-26" : "2026-06-22", nth: e.nth };
        return { kind: "fill", role: e.role, name: e.name, value: `Sample ${e.name}`.slice(0, 40), nth: e.nth };
      };
      const fills = firsts.map(valid).filter((a): a is Action => !!a);
      const tapSubmit: StepDef = { do: { kind: "tap", role: "button", name: submit.name } };
      candidates.push(mk(base, "form-valid", [...prefix, ...fills.map((a) => ({ do: a })), tapSubmit], `fill every field with a plausible value and tap '${submit.name}'`, true));
      if (firsts.some((e) => infoOf(e).required)) {
        dates = 0;
        const optional = firsts.filter((e) => !infoOf(e).required).map(valid).filter((a): a is Action => !!a);
        candidates.push(mk(base, "form-blocked", [...prefix, ...optional.map((a) => ({ do: a })), tapSubmit], `tap '${submit.name}' with the required fields empty`, false));
      }
      // Unnamed boxes of one kind behave alike: the first stands for all of them.
      for (const e of firsts.filter((x) => infoOf(x).type === "number" && firsts.find((y) => y.role === x.role && y.name === x.name) === x)) {
        const i = infoOf(e);
        const over = (i.max !== "" ? Number(i.max) : 100) + 84;
        const under = (i.min !== "" ? Number(i.min) : 0) - 4;
        for (const [label, value] of [["above its maximum", over], ["below its minimum", under]] as const) {
          candidates.push(mk(base, "form-edge", [...prefix, { do: { kind: "fill", role: e.role, name: e.name, value: String(value), nth: e.nth } }], `type ${value} (${label}) into '${e.name}'`));
        }
      }
    }
  };

  while (routes.length) {
    const route = routes.shift()!;
    if (visitedRoutes.has(route)) continue;
    visitedRoutes.add(route);
    const first = await tryVisit(`open ${route}`, [{ do: { kind: "open", route } }]);
    if (!first) continue;
    const open: StepDef = { do: { kind: "open", route }, ...(first.seen.hint ? { until: first.seen.hint } : {}) };
    const base = slug(route);
    candidates.push(mk(base, "open", [open], `open ${route} and look`));
    // A page that takes an id should say something sensible when the id does not exist. Clicking never reaches that state.
    const probe = route.replace(/\/\d+$/, "/999");
    if (probe !== route && !visitedRoutes.has(probe)) {
      const missing = await tryVisit(`open ${probe}`, [{ do: { kind: "open", route: probe } }]);
      if (missing) candidates.push(mk(base, "open", [{ do: { kind: "open", route: probe }, ...(missing.seen.hint ? { until: missing.seen.hint } : {}) }], `open ${probe}: the same page for an id that does not exist`));
    }
    await exploreState(base, [open], 0);
  }

  // Keep only journeys that replay identically twice; order by usefulness and cut to the budget.
  const rank = (p: Proposal) => PRIORITY.indexOf(p.kind);
  const ordered = [...candidates].sort((a, b) => rank(a) - rank(b));
  const proposals: Proposal[] = [];
  const dropped: ExploreResult["dropped"] = [...failures];
  for (const p of ordered) {
    if (proposals.length >= maxJourneys) {
      dropped.push({ id: p.journey.id, reason: "over budget" });
      continue;
    }
    try {
      const a = await observeOnWeb(ref, p.journey.as, p.journey.steps, p.journey.id);
      const b = await observeOnWeb(ref, p.journey.as, p.journey.steps, p.journey.id);
      if (JSON.stringify(a) === JSON.stringify(b)) proposals.push(p);
      else dropped.push({ id: p.journey.id, reason: "not stable across two replays" });
    } catch (e) {
      dropped.push({ id: p.journey.id, reason: `replay failed: ${e instanceof Error ? e.message.split("\n")[0] : "error"}` });
    }
  }
  return { proposals, dropped };
}

export async function exploreApp(ref: Reference | ObserveTarget, o: ExploreOptions): Promise<Proposal[]> {
  return (await exploreAppDetailed(ref, o)).proposals;
}
