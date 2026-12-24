import type { Request, SemNode, Trace } from "./trace";

export type Tier = "T0" | "T1" | "T2";

export type Diff = {
  tier: Tier;
  kind: string;
  /** Index of the step the problem is in. Absent for trace-wide problems. */
  step?: number;
  message: string;
};

export type DiffOptions = {
  /** Body field names ignored at any depth, e.g. server-generated timestamps. */
  mask?: string[];
};

// ---------- T1: semantic tree ----------

type Flat = { role: string; name: string; value: string };

const LAYOUT_ROLES = new Set(["generic", "none", "presentation"]);

const squash = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

function isLayoutOnly(n: SemNode): boolean {
  return LAYOUT_ROLES.has(n.role) || (n.role === "group" && squash(n.name) === "");
}

const CONTROL_ROLES = new Set(["textbox", "spinbutton", "combobox", "searchbox", "slider", "switch", "checkbox", "radio"]);
const CONTAINER_ROLES = new Set(["cell", "gridcell", "row", "columnheader", "rowheader"]);

const hasControl = (n: SemNode): boolean => (n.children ?? []).some((c) => CONTROL_ROLES.has(c.role) || hasControl(c));

/**
 * A cell or row is named from its content, so one that holds a form control takes part of its name from the
 * control's current value. Browsers cache that name and it can lag the control, so it is not compared; the control
 * itself, with its own value, still is.
 */
const nameIsComputedFromControl = (n: SemNode): boolean => CONTAINER_ROLES.has(n.role) && hasControl(n);

/**
 * A toast leaves on a timer, so whether an older one is still up depends on how fast the run was. Only the newest
 * (listed first) is compared. "Notifications" is how the web's toast library names its region.
 */
function newestToastOnly(n: SemNode, inRegion = false): SemNode {
  const here = inRegion || (n.role === "region" && squash(n.name).startsWith("Notifications"));
  if (!n.children) return n;
  const kept = here && n.role === "list" ? n.children.slice(0, 1) : n.children;
  return { ...n, children: kept.map((c) => newestToastOnly(c, here)) };
}

/** Pre-order list of meaningful nodes; layout-only wrappers are dissolved. */
function flatten(nodes: SemNode[], out: Flat[] = []): Flat[] {
  for (const n of nodes) {
    if (!isLayoutOnly(n)) out.push({ role: n.role, name: nameIsComputedFromControl(n) ? "" : squash(n.name), value: squash(n.value) });
    if (n.children) flatten(n.children, out);
  }
  return out;
}

const key = (f: Flat) => `${f.role}\u0000${f.name}\u0000${f.value}`;
const label = (f: Flat) => `${f.role} "${f.name}"${f.value ? ` = "${f.value}"` : ""}`;

type Op = { t: "eq" } | { t: "del"; f: Flat } | { t: "ins"; f: Flat };

/** Longest-common-subsequence alignment of web (a) against mobile (b). */
function align(a: Flat[], b: Flat[]): Op[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = key(a[i]!) === key(b[j]!) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (key(a[i]!) === key(b[j]!)) {
      ops.push({ t: "eq" });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ t: "del", f: a[i++]! });
    } else {
      ops.push({ t: "ins", f: b[j++]! });
    }
  }
  while (i < n) ops.push({ t: "del", f: a[i++]! });
  while (j < m) ops.push({ t: "ins", f: b[j++]! });
  return ops;
}

/** A meaningful node with the identity of its nearest meaningful ancestor: that ancestor's key plus its occurrence number. */
type Placed = { f: Flat; id: string; parent: string | null };

function place(nodes: SemNode[]): Placed[] {
  const seen = new Map<string, number>();
  const out: Placed[] = [];
  const walk = (list: SemNode[], parent: string | null) => {
    for (const n of list) {
      let next = parent;
      if (!isLayoutOnly(n)) {
        const f: Flat = { role: n.role, name: nameIsComputedFromControl(n) ? "" : squash(n.name), value: squash(n.value) };
        const k = key(f);
        const occ = seen.get(k) ?? 0;
        seen.set(k, occ + 1);
        next = `${k}\u0000#${occ}`;
        out.push({ f, id: next, parent });
      }
      if (n.children) walk(n.children, next);
    }
  };
  walk(nodes, null);
  return out;
}

/**
 * Nodes present on both sides (same key and occurrence) whose nearest meaningful ancestor differs. Only reported when
 * both ancestors exist on the other side too; a parent that is simply missing is already reported as missing.
 */
function diffContainment(web: SemNode[], mobile: SemNode[], step: number): Diff[] {
  const wp = place(web);
  const mp = new Map(place(mobile).map((p) => [p.id, p]));
  const webIds = new Set(wp.map((p) => p.id));
  const diffs: Diff[] = [];
  for (const w of wp) {
    const m = mp.get(w.id);
    if (!m || m.parent === w.parent) continue;
    const parentOk = (p: string | null) => p === null || (webIds.has(p) && mp.has(p));
    if (!parentOk(w.parent) || !parentOk(m.parent)) continue;
    const name = (id: string | null) => (id === null ? "the page root" : id.split("\u0000").slice(0, 2).join(" ").replace(" ", ' "') + '"');
    diffs.push({
      tier: "T1",
      kind: "containment",
      step,
      message: `${label(w.f)} sits under ${name(m.parent)} on mobile but under ${name(w.parent)} on web.`,
    });
  }
  return diffs;
}

function diffSemantic(web: SemNode[], mobile: SemNode[], step: number): Diff[] {
  return [...diffFlat(web, mobile, step), ...diffContainment(web, mobile, step)];
}

function diffFlat(web: SemNode[], mobile: SemNode[], step: number): Diff[] {
  const a = flatten(web);
  const b = flatten(mobile);
  const sortedKeys = (xs: Flat[]) => xs.map(key).sort().join("\n");
  if (a.length === b.length && a.every((f, i) => key(f) === key(b[i]!))) return [];
  if (a.length === b.length && sortedKeys(a) === sortedKeys(b)) {
    return [{ tier: "T1", kind: "order", step, message: "Same meaningful nodes, different order." }];
  }

  const diffs: Diff[] = [];
  const ops = align(a, b);
  // Group each run of non-equal ops, then pair deletions with insertions for sharper messages.
  for (let k = 0; k < ops.length; ) {
    if (ops[k]!.t === "eq") {
      k++;
      continue;
    }
    const dels: Flat[] = [];
    const inss: Flat[] = [];
    while (k < ops.length && ops[k]!.t !== "eq") {
      const op = ops[k++]!;
      if (op.t === "del") dels.push(op.f);
      else if (op.t === "ins") inss.push(op.f);
    }
    const pairBy = (match: (x: Flat, y: Flat) => boolean, kind: string, why: (x: Flat, y: Flat) => string) => {
      for (let d = 0; d < dels.length; d++) {
        const i = inss.findIndex((y) => match(dels[d]!, y));
        if (i >= 0) {
          diffs.push({ tier: "T1", kind, step, message: why(dels[d]!, inss[i]!) });
          dels.splice(d--, 1);
          inss.splice(i, 1);
        }
      }
    };
    pairBy((x, y) => x.role === y.role && x.name === y.name, "value", (x, y) => `Value differs on ${x.role} "${x.name}": web "${x.value}", mobile "${y.value}".`);
    pairBy((x, y) => x.role === y.role, "name", (x, y) => `Accessible name differs on ${x.role}: web "${x.name}", mobile "${y.name}".`);
    pairBy((x, y) => x.name === y.name && x.value === y.value, "role", (x, y) => `Role differs for "${x.name}": web ${x.role}, mobile ${y.role}.`);
    for (const f of dels) diffs.push({ tier: "T1", kind: "node-missing", step, message: `Mobile is missing ${label(f)}.` });
    for (const f of inss) diffs.push({ tier: "T1", kind: "node-extra", step, message: `Mobile has an extra ${label(f)}.` });
  }
  return diffs;
}

// ---------- T2: requests, navigation, journey shape ----------

function strip(v: unknown, mask: Set<string>): unknown {
  if (Array.isArray(v)) return v.map((x) => strip(x, mask));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      if (!mask.has(k)) out[k] = strip((v as Record<string, unknown>)[k], mask);
    }
    return out;
  }
  return v;
}

const canon = (r: Request, mask: Set<string>) => JSON.stringify(strip(r.body ?? null, mask));

function diffRequests(web: Request[], mobile: Request[], step: number, mask: Set<string>): Diff[] {
  const wl = web.map((r) => ({ op: r.op, c: canon(r, mask) }));
  const ml = mobile.map((r) => ({ op: r.op, c: canon(r, mask) }));
  // Cancel exact matches (order-insensitive).
  for (let i = 0; i < wl.length; i++) {
    const j = ml.findIndex((m) => m.op === wl[i]!.op && m.c === wl[i]!.c);
    if (j >= 0) {
      wl.splice(i--, 1);
      ml.splice(j, 1);
    }
  }
  const diffs: Diff[] = [];
  for (let i = 0; i < wl.length; i++) {
    const j = ml.findIndex((m) => m.op === wl[i]!.op);
    if (j >= 0) {
      diffs.push({ tier: "T2", kind: "request-body", step, message: `${wl[i]!.op} body differs: web ${wl[i]!.c}, mobile ${ml[j]!.c}.` });
      wl.splice(i--, 1);
      ml.splice(j, 1);
    }
  }
  for (const r of wl) diffs.push({ tier: "T2", kind: "request-missing", step, message: `Mobile never sent ${r.op} ${r.c}.` });
  for (const r of ml) diffs.push({ tier: "T2", kind: "request-extra", step, message: `Mobile sent an extra ${r.op} ${r.c}.` });
  return diffs;
}

/** What a step put on the clipboard: the same texts, in the same order. */
function diffCopied(web: string[], mobile: string[], step: number): Diff[] {
  const q = (t: string) => JSON.stringify(t.length > 80 ? t.slice(0, 77) + "..." : t);
  const diffs: Diff[] = [];
  for (let i = 0; i < Math.max(web.length, mobile.length); i++) {
    const w = web[i];
    const m = mobile[i];
    if (w === m) continue;
    if (w !== undefined && m === undefined) diffs.push({ tier: "T2", kind: "copy-missing", step, message: `Mobile never copied ${q(w)}.` });
    else if (w === undefined && m !== undefined) diffs.push({ tier: "T2", kind: "copy-extra", step, message: `Mobile copied ${q(m)}, which the web did not.` });
    else diffs.push({ tier: "T2", kind: "copy-text", step, message: `Copied text differs: web ${q(w!)}, mobile ${q(m!)}.` });
  }
  return diffs;
}

// ---------- public API ----------

/** Compare a web reference trace with a mobile trace of the same journey. */
export function diffTraces(web: Trace, mobile: Trace, opts: DiffOptions = {}): Diff[] {
  const mask = new Set(opts.mask ?? []);
  const diffs: Diff[] = [];
  if (web.steps.length !== mobile.steps.length) {
    diffs.push({
      tier: "T2",
      kind: "step-count",
      message: `Journey length differs: web ${web.steps.length} steps, mobile ${mobile.steps.length}.`,
    });
  }
  const n = Math.min(web.steps.length, mobile.steps.length);
  for (let i = 0; i < n; i++) {
    const w = web.steps[i]!;
    const m = mobile.steps[i]!;
    if (w.action !== m.action) {
      diffs.push({ tier: "T2", kind: "action", step: i, message: `Different action: web "${w.action}", mobile "${m.action}".` });
    }
    if (w.navigation !== m.navigation) {
      diffs.push({ tier: "T2", kind: "navigation", step: i, message: `Navigation differs: web ${w.navigation}, mobile ${m.navigation}.` });
    }
    diffs.push(...diffRequests(w.requests, m.requests, i, mask));
    diffs.push(...diffCopied(w.copied ?? [], m.copied ?? [], i));
    diffs.push(...diffSemantic(w.semantic.map((x) => newestToastOnly(x)), m.semantic.map((x) => newestToastOnly(x)), i));
  }
  return diffs.sort((x, y) => (x.step ?? -1) - (y.step ?? -1));
}

/**
 * T0: every dynamic value shown on the web page must be derivable from the mobile payload.
 * Only values count, not object keys.
 */
export function checkPayloadSufficiency(dynamic: string[], payload: unknown): Diff[] {
  const leaves = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
    else if (v !== null && v !== undefined) leaves.add(String(v).trim());
  };
  walk(payload);
  return dynamic
    .filter((d) => !leaves.has(d.trim()))
    .map((d) => ({ tier: "T0" as const, kind: "data-missing", message: `Value "${d}" is shown on web but not present in the mobile payload.` }));
}
