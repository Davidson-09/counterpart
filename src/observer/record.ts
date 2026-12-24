import { installClipboardRecorder, takeCopied } from "./clipboard";
import type { Locator, Page, Request } from "@playwright/test";
import { describeAction, type Action, type Spec, type StepDef } from "../spec";
import type { Presentation, SemNode, Step, Trace } from "../trace";
import { FIXED_NOW, type Reference } from "../web/harness";
import { mainContent, parseAria } from "./aria";
import { observeMain, regionOf } from "./presentation";
import type { Journey } from "../journey";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const inflight = new WeakMap<Page, Set<Request>>();

/** Follow the page's requests from before its first action, so settle() can tell whether data is still on the way. */
function track(page: Page): Set<Request> {
  let open = inflight.get(page);
  if (!open) {
    const set = (open = new Set<Request>());
    inflight.set(page, set);
    page.on("request", (r) => set.add(r));
    page.on("requestfinished", (r) => set.delete(r));
    page.on("requestfailed", (r) => set.delete(r));
  }
  return open;
}

export async function perform(page: Page, base: string, a: Action) {
  track(page);
  switch (a.kind) {
    case "open":
      // A dev server compiles a route on its first visit, which can take well over the default 30 s.
      await page.goto(base + a.route, { waitUntil: "domcontentloaded", timeout: 90_000 });
      return;
    case "tap": {
      const scope = a.within ? page.getByRole("row", { name: a.within }) : page;
      const loc = scope.getByRole(a.role as any, { name: a.name, exact: true });
      await (a.nth !== undefined ? loc.nth(a.nth) : loc).click();
      return;
    }
    case "fill": {
      const loc = page.getByRole(a.role as any, { name: a.name, exact: true });
      await (a.nth !== undefined ? loc.nth(a.nth) : loc).fill(a.value);
      return;
    }
    case "select": {
      const loc = page.getByRole(a.role as any, { name: a.name, exact: true });
      await (a.nth !== undefined ? loc.nth(a.nth) : loc).selectOption({ label: a.value });
      return;
    }
  }
}

/** What a person can act on right now, as the page's snapshot text. */
export async function snapshotMain(page: Page, region?: (page: Page) => Locator): Promise<string> {
  return (await regionOf(page, region)).ariaSnapshot();
}

const isLoading = (tree: SemNode[]): boolean =>
  tree.some((n) => /^\s*loading\b/i.test(n.name ?? "") || /^\s*loading\b/i.test(n.value ?? "") || (n.children ? isLoading(n.children) : false));

/** Nothing to read yet, or a page that says it is still loading (a query waiting to retry has no request open). */
const unfinished = (snapshot: string) => {
  const tree = mainContent(parseAria(snapshot));
  return !tree.length || isLoading(tree);
};

/** Wait for the readiness hint, then until no request is in flight and the region stops changing (three identical reads). */
export async function settle(page: Page, until?: StepDef["until"], region?: (page: Page) => Locator, quietMs = 0) {
  // An app may act a moment after a person stops typing (a debounced search): do not read the page before that moment has passed.
  if (quietMs) await sleep(quietMs);
  if (until) await page.getByRole(until.role as any, { name: until.name }).first().waitFor({ timeout: 90_000 });
  let prev = "";
  let same = 0;
  const deadline = Date.now() + 30_000;
  // A disabled control usually means work is still going on behind an unchanging screen, so wait longer before believing it.
  const enough = () => (prev.includes("[disabled]") ? 10 : 3);
  while (same < enough() && Date.now() < deadline) {
    const cur = await snapshotMain(page, region).catch(() => "");
    same = cur === prev && cur !== "" && !unfinished(cur) && track(page).size === 0 ? same + 1 : 0;
    prev = cur;
    await sleep(250);
  }
}

const leavesOf = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach((x) => leavesOf(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => leavesOf(x, out));
  else if (typeof v === "string" || typeof v === "number") out.push(String(v));
  return out;
};

const textOf = (nodes: SemNode[], out: string[] = []): string[] => {
  for (const n of nodes) {
    if (n.name) out.push(n.name);
    if (n.value) out.push(n.value);
    if (n.children) textOf(n.children, out);
  }
  return out;
};

/** Fixture strings (len >= 4) that the page actually shows: what the mobile payload must carry. */
function dynamicValues(fixtures: any, trace: Trace): string[] {
  // Skip enum-style codes ("employee", "draft"): they are labels, not data, and collide with ordinary words.
  const leaves = new Set(leavesOf(fixtures.tables).filter((s) => s.length >= 4 && !/^[a-z_]+$/.test(s)));
  const shown = trace.steps.flatMap((s) => textOf(s.semantic)).join("\n");
  const found = [...leaves].filter((l) => shown.includes(l));
  // A value contained in another required value is already implied by it ("Okafor" inside "Sam Okafor").
  return found.filter((l) => !found.some((o) => o !== l && o.includes(l))).sort();
}

/** One database or API write seen while a step ran, as the operation the phone would have to make. */
export type WriteOp = { op: string; body?: unknown };

/**
 * What the observer needs from the app under test, whatever it is built on: where it is, who can sign in, how to start
 * from known data, and what it wrote. The reference apps implement it over a Supabase stub; the stranger over a real database.
 */
export interface ObserveTarget {
  url: string;
  fixtures: any;
  /** The frozen instant this app runs on. Defaults to the reference apps' FIXED_NOW. */
  now?: string;
  openAs(as: string): Promise<{ page: Page; close(): Promise<void> }>;
  /** Back to the known starting data. */
  reset(): void | Promise<void>;
  /** The writes made since the last call (or since reset). */
  drainWrites(): Promise<WriteOp[]>;
  /** The part of the page that is the screen. Defaults to the `main` landmark; apps without one name their own. */
  region?: (page: Page) => Locator;
  /** How long to wait after each action before reading the page: covers an app that reacts after a pause (a debounced search). */
  quietMs?: number;
}

const isTarget = (x: Reference | ObserveTarget): x is ObserveTarget => "drainWrites" in x;

/** The Supabase-stub reference app as an observation target. */
export function referenceTarget(ref: Reference): ObserveTarget {
  let written = 0;
  return {
    url: ref.web.url,
    fixtures: ref.fixtures,
    openAs: (as) => ref.openAs(as),
    reset() {
      ref.stub.reset();
      written = 0;
    },
    async drainWrites() {
      const fresh = ref.stub.writes.slice(written);
      written = ref.stub.writes.length;
      return fresh.map((w) => ({ op: `${w.table}.${w.kind}`, body: w.kind === "update" || w.kind === "delete" ? { where: w.filter, set: w.body } : w.body }));
    },
  };
}

/** Run a journey's steps on the web app and observe each one. */
export async function observeOnWeb(ref: Reference | ObserveTarget, token: string, steps: StepDef[], id: string): Promise<Trace> {
  return (await observeWithPresentation(ref, token, steps, id)).trace;
}

/** What the web did, and beside it how each step's page looked beyond what is compared (outside links, pictures, line breaks). */
export async function observeWithPresentation(ref: Reference | ObserveTarget, token: string, steps: StepDef[], id: string): Promise<{ trace: Trace; presentation: Presentation[] }> {
  const target = isTarget(ref) ? ref : referenceTarget(ref);
  await target.reset();
  const { page, close } = await target.openAs(token);
  try {
    await installClipboardRecorder(page);
    const out: Step[] = [];
    const looks: Presentation[] = [];
    for (const s of steps) {
      const before = new URL(page.url() === "about:blank" ? target.url : page.url()).pathname;
      await perform(page, target.url, s.do);
      await settle(page, s.until, target.region, target.quietMs);
      const after = new URL(page.url()).pathname;
      const navigation = s.do.kind === "open" ? (after === s.do.route ? "stay" : after) : after === before ? "stay" : after;
      const writes = await target.drainWrites();
      const seen = await observeMain(page, target.region);
      const copied = await takeCopied(page);
      out.push({ action: describeAction(s.do), navigation, requests: writes, semantic: seen.semantic, ...(copied.length ? { copied } : {}) });
      looks.push(seen.presentation);
    }
    return { trace: { version: 1, id: id, steps: out }, presentation: looks };
  } finally {
    await close();
  }
}

export async function recordJourney(ref: Reference | ObserveTarget, j: Journey, fixture = "slice-a"): Promise<Spec> {
  const { trace: then, presentation } = await observeWithPresentation(ref, j.as, j.steps, j.id);
  return {
    version: 1,
    id: j.id,
    given: { fixture, now: isTarget(ref) ? ref.now ?? FIXED_NOW : FIXED_NOW, as: j.as },
    when: j.steps,
    then,
    dynamic: dynamicValues(ref.fixtures, then),
    ...(presentation.some((p) => Object.keys(p).length) ? { presentation } : {}),
  };
}

/** Replay a committed spec on the web app and return what was observed. */
export function replayOnWeb(ref: Reference | ObserveTarget, spec: Spec): Promise<Trace> {
  return observeOnWeb(ref, spec.given.as, spec.when, spec.id);
}
