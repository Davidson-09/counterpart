import path from "node:path";
import { Node, Project, SyntaxKind } from "ts-morph";
import { inventory, type ActionInfo } from "../lens/inventory";
import type { SemNode } from "../trace";
import type { Spec } from "../spec";

/**
 * What the web app is, in the terms that matter to the phone app: which routes exist, what the server code each route
 * reaches takes and reads (its parameters, tables and the strings in its body, such as column names), and, from recorded
 * specs, what a person sees and which requests are made. Comments, spacing and renamed local variables are not part of it,
 * so a clean-up on the web is not reported as drift.
 */
export type ActionSnap = { id: string; params: string; tables: string[]; literals: string[] };
export type RouteSnap = { file: string; actions: ActionSnap[] };
export type SpecSnap = { nodes: string[]; requests: string[] };
export type Snapshot = { version: 1; routes: Record<string, RouteSnap>; specs: Record<string, SpecSnap> };

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const uniq = (xs: string[]) => [...new Set(xs)].sort();

function describeAction(project: Project, root: string, info: ActionInfo): ActionSnap {
  const id = `${info.file}#${info.name}`;
  const sf = project.addSourceFileAtPathIfExists(path.join(root, info.file));
  let fn: Node | undefined = sf?.getFunction(info.name);
  if (!fn) {
    const init = sf?.getVariableDeclaration(info.name)?.getInitializer();
    if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) fn = init;
  }
  if (!fn || !(Node.isFunctionDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn))) return { id, params: "", tables: info.tables, literals: [] };
  // The action and, transitively, the functions of the same file it calls: a query often lives in a helper.
  const bodies: Node[] = [fn];
  const seen = new Set<string>([info.name]);
  for (let i = 0; i < bodies.length; i++) {
    for (const call of bodies[i]!.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isIdentifier(callee) || seen.has(callee.getText())) continue;
      const helper = sf?.getFunction(callee.getText());
      if (helper) {
        seen.add(callee.getText());
        bodies.push(helper);
      }
    }
  }
  const literals = bodies
    .flatMap((b) => [
      ...b.getDescendantsOfKind(SyntaxKind.StringLiteral).map((n) => n.getLiteralText()),
      ...b.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral).map((n) => n.getLiteralText()),
    ])
    .map(norm)
    .filter(Boolean);
  return { id, params: norm(fn.getParameters().map((p) => p.getText()).join(", ")), tables: [...info.tables].sort(), literals: uniq(literals) };
}

/** The structure of a web checkout: every route, with the server code it reaches. */
export function snapshotWeb(root: string, opts: { routes?: string[] } = {}): Snapshot {
  const abs = path.resolve(root);
  const project = new Project({ useInMemoryFileSystem: false, skipAddingFilesFromTsConfig: true, skipFileDependencyResolution: true });
  const routes: Record<string, RouteSnap> = {};
  for (const s of inventory(abs, opts.routes ? { routes: opts.routes } : {})) {
    const infos = [...s.actions, ...s.reads];
    routes[s.route] = { file: s.file, actions: infos.map((i) => describeAction(project, abs, i)).sort((a, b) => a.id.localeCompare(b.id)) };
  }
  return { version: 1, routes, specs: {} };
}

const label = (n: SemNode) => `${n.role}${n.name === undefined ? "" : ` ${JSON.stringify(n.name)}`}`;
const flatten = (ns: SemNode[]): string[] => ns.flatMap((n) => [label(n), ...flatten(n.children ?? [])]);

/** What recorded specs show a person: the roles and names on screen at each step, and the requests made. */
export function snapshotSpecs(specs: Spec[]): Snapshot {
  const out: Record<string, SpecSnap> = {};
  for (const s of specs) {
    const steps = s.then.steps;
    out[s.id] = { nodes: uniq(steps.flatMap((st) => flatten(st.semantic))), requests: uniq(steps.flatMap((st) => st.requests.map((r) => r.op))) };
  }
  return { version: 1, routes: {}, specs: out };
}

export type Change =
  | { kind: "route-added"; route: string }
  | { kind: "route-removed"; route: string }
  | { kind: "action-changed"; route: string; action: string; params: { before: string; after: string } | null; tables: { before: string[]; after: string[] } | null; literalsAdded: string[]; literalsRemoved: string[] }
  | { kind: "action-added"; route: string; action: string }
  | { kind: "action-removed"; route: string; action: string }
  | { kind: "journey-broken"; spec: string; error: string }
  | { kind: "journey-unstable"; spec: string }
  | { kind: "spec-added"; spec: string }
  | { kind: "spec-removed"; spec: string }
  | { kind: "spec-changed"; spec: string; nodesAdded: string[]; nodesRemoved: string[]; requestsAdded: string[]; requestsRemoved: string[] };

const minus = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Everything that differs between two snapshots, in a stable order: routes, then specs. */
export function diffSnapshots(before: Snapshot, after: Snapshot): Change[] {
  const out: Change[] = [];
  const routes = uniq([...Object.keys(before.routes), ...Object.keys(after.routes)]);
  for (const r of routes) {
    const a = before.routes[r];
    const b = after.routes[r];
    if (!a) out.push({ kind: "route-added", route: r });
    else if (!b) out.push({ kind: "route-removed", route: r });
  }
  for (const r of routes) {
    const a = before.routes[r];
    const b = after.routes[r];
    if (!a || !b) continue;
    const ids = uniq([...a.actions.map((x) => x.id), ...b.actions.map((x) => x.id)]);
    for (const id of ids) {
      const x = a.actions.find((y) => y.id === id);
      const y = b.actions.find((z) => z.id === id);
      if (!x) out.push({ kind: "action-added", route: r, action: id });
      else if (!y) out.push({ kind: "action-removed", route: r, action: id });
      else {
        const params = x.params === y.params ? null : { before: x.params, after: y.params };
        const tables = same(x.tables, y.tables) ? null : { before: x.tables, after: y.tables };
        const literalsAdded = minus(y.literals, x.literals);
        const literalsRemoved = minus(x.literals, y.literals);
        if (params || tables || literalsAdded.length || literalsRemoved.length) out.push({ kind: "action-changed", route: r, action: id, params, tables, literalsAdded, literalsRemoved });
      }
    }
  }
  const specs = uniq([...Object.keys(before.specs), ...Object.keys(after.specs)]);
  for (const id of specs) {
    const a = before.specs[id];
    const b = after.specs[id];
    if (!a) out.push({ kind: "spec-added", spec: id });
    else if (!b) out.push({ kind: "spec-removed", spec: id });
    else {
      const nodesAdded = minus(b.nodes, a.nodes);
      const nodesRemoved = minus(a.nodes, b.nodes);
      const requestsAdded = minus(b.requests, a.requests);
      const requestsRemoved = minus(a.requests, b.requests);
      if (nodesAdded.length || nodesRemoved.length || requestsAdded.length || requestsRemoved.length) out.push({ kind: "spec-changed", spec: id, nodesAdded, nodesRemoved, requestsAdded, requestsRemoved });
    }
  }
  return out;
}
