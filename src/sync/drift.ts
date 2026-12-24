import type { Spec } from "../spec";
import type { Change } from "./snapshot";

export type ScreenRef = { route: string; typescript?: string; kotlin?: string };
export type DriftItem = {
  route: string;
  /** Plain-language reasons this route owes work. */
  reasons: string[];
  /** Specs to record again (the web changed under them). */
  specsToReRecord: string[];
  /** Mobile screen files to look at, per target. */
  screens: { target: "typescript" | "kotlin"; file: string }[];
  /** The server code behind the route changed in a way the phone API may need to follow. */
  contractMayChange: boolean;
  newScreen?: true;
  retire?: true;
  specChanges?: Extract<Change, { kind: "spec-changed" }> extends infer C ? Omit<C & object, "kind">[] : never;
};
export type DriftReport = { items: DriftItem[]; text: string };

const patternOf = (route: string) => new RegExp("^" + route.replace(/\[[^\]]+\]/g, "[^/]+") + "$");

/** Routes a spec visits: where it opens, and where it navigates to. */
function routesOfSpec(s: Spec): string[] {
  const opened = s.when.flatMap((st) => (st.do.kind === "open" ? [st.do.route] : []));
  return [...new Set([...opened, ...s.then.steps.map((x) => x.navigation).filter((n) => n.startsWith("/"))])];
}

/** The screen route (pattern) that owns a concrete path such as "/items/1". */
const ownerOf = (path: string, screens: ScreenRef[]) => screens.find((s) => patternOf(s.route).test(path))?.route;

/** What the web changing means for the phone app: which routes owe work, which specs to record again, which screen files to open. */
export function driftReport(changes: Change[], ctx: { specs: Spec[]; screens: ScreenRef[] }): DriftReport {
  const items = new Map<string, DriftItem>();
  const item = (route: string): DriftItem => {
    let it = items.get(route);
    if (!it) {
      const ref = ctx.screens.find((s) => s.route === route);
      it = { route, reasons: [], specsToReRecord: [], screens: [], contractMayChange: false };
      if (ref?.typescript) it.screens.push({ target: "typescript", file: ref.typescript });
      if (ref?.kotlin) it.screens.push({ target: "kotlin", file: ref.kotlin });
      items.set(route, it);
    }
    return it;
  };
  const specsOfRoute = (route: string) => ctx.specs.filter((s) => routesOfSpec(s).some((r) => ownerOf(r, ctx.screens) === route)).map((s) => s.id);
  const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");

  for (const c of changes) {
    if (c.kind === "route-added") {
      const it = item(c.route);
      it.reasons.push("new route on the web: the phone has no screen for it");
      it.contractMayChange = true;
      it.newScreen = true;
    } else if (c.kind === "route-removed") {
      const it = item(c.route);
      it.reasons.push("route removed on the web: the phone screen can be retired");
      it.retire = true;
    } else if (c.kind === "action-added" || c.kind === "action-removed" || c.kind === "action-changed") {
      const it = item(c.route);
      const name = c.action.split("#")[1];
      if (c.kind === "action-added") it.reasons.push(`new server code behind the route: ${name}`);
      else if (c.kind === "action-removed") it.reasons.push(`server code behind the route was removed: ${name}`);
      else {
        const bits: string[] = [];
        if (c.params) bits.push(`takes different inputs (${c.params.before || "none"} → ${c.params.after || "none"})`);
        if (c.tables) bits.push(`reads different tables (${c.tables.before.join(", ") || "none"} → ${c.tables.after.join(", ") || "none"})`);
        if (c.literalsRemoved.length) bits.push(`no longer uses ${list(c.literalsRemoved)}`);
        if (c.literalsAdded.length) bits.push(`now uses ${list(c.literalsAdded)}`);
        it.reasons.push(`${name} ${bits.join("; ")}`);
      }
      it.contractMayChange = true;
      for (const id of specsOfRoute(c.route)) if (!it.specsToReRecord.includes(id)) it.specsToReRecord.push(id);
    } else if (c.kind === "journey-unstable") {
      const spec = ctx.specs.find((s) => s.id === c.spec);
      const first = spec ? routesOfSpec(spec).map((r) => ownerOf(r, ctx.screens)).find(Boolean) : undefined;
      item(first ?? "(unknown route)").reasons.push(`the journey "${c.spec}" recorded differently twice with no change in between: it is unstable (a timer, a toast or an animation?) and was left out`);
    } else if (c.kind === "journey-broken") {
      const spec = ctx.specs.find((s) => s.id === c.spec);
      const first = spec ? routesOfSpec(spec).map((r) => ownerOf(r, ctx.screens)).find(Boolean) : undefined;
      const it = item(first ?? "(unknown route)");
      it.reasons.push(`the journey "${c.spec}" no longer runs on the changed web (${c.error}): a person has to update the journey`);
      if (!it.specsToReRecord.includes(c.spec)) it.specsToReRecord.push(c.spec);
    } else if (c.kind === "spec-changed") {
      const spec = ctx.specs.find((s) => s.id === c.spec);
      const first = spec ? routesOfSpec(spec).map((r) => ownerOf(r, ctx.screens)).find(Boolean) : undefined;
      const it = item(first ?? "(unknown route)");
      const { kind: _k, ...rest } = c;
      ((it.specChanges ??= []) as unknown[]).push(rest);
    }
  }

  // Journeys that changed in the same way are one reason, not many.
  const effect = (c: { nodesAdded: string[]; nodesRemoved: string[]; requestsAdded: string[]; requestsRemoved: string[] }, one: boolean) => {
    const s = one ? "s" : "";
    const bits: string[] = [];
    if (c.nodesAdded.length) bits.push(`now show${s} ${c.nodesAdded.join(", ")}`);
    if (c.nodesRemoved.length) bits.push(`no longer show${s} ${c.nodesRemoved.join(", ")}`);
    if (c.requestsAdded.length) bits.push(`now make${s} ${c.requestsAdded.join(", ")}`);
    if (c.requestsRemoved.length) bits.push(`no longer make${s} ${c.requestsRemoved.join(", ")}`);
    return bits.join("; ");
  };
  type SpecEffect = { spec: string; nodesAdded: string[]; nodesRemoved: string[]; requestsAdded: string[]; requestsRemoved: string[] };
  for (const it of items.values()) {
    const groups = new Map<string, SpecEffect[]>();
    for (const c of (it.specChanges ?? []) as SpecEffect[]) groups.set(effect(c, false), [...(groups.get(effect(c, false)) ?? []), c]);
    for (const [, cs] of groups) {
      it.reasons.push(cs.length === 1 ? `the recorded journey "${cs[0]!.spec}" ${effect(cs[0]!, true)}` : `${cs.length} recorded journeys (${cs.map((c) => c.spec).join(", ")}) ${effect(cs[0]!, false)}`);
    }
  }

  const out = [...items.values()].sort((a, b) => a.route.localeCompare(b.route));
  const text = out.length === 0 ? "Nothing changed on the web that the phone app needs to follow." : out.map(render).join("\n\n");
  return { items: out, text };
}

function render(it: DriftItem): string {
  const lines = [`${it.route}`, ...it.reasons.map((r) => `  - ${r}`)];
  if (it.specsToReRecord.length) lines.push(`  Record again: ${it.specsToReRecord.join(", ")}`);
  if (it.screens.length) lines.push(`  Screens to look at: ${it.screens.map((s) => `${s.target} ${s.file}`).join("; ")}`);
  if (it.contractMayChange) lines.push("  The phone API may need to follow.");
  return lines.join("\n");
}
