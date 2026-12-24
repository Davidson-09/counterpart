import { readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { Project, SyntaxKind, type SourceFile } from "ts-morph";

export type ActionInfo = {
  name: string;
  /** Path of the 'use server' module, relative to the project root. */
  file: string;
  /** Tables read or written via .from('x'); RPCs appear as "rpc:name". */
  tables: string[];
  /** process.env names read directly inside the action body. */
  env: string[];
};

export type Screen = {
  route: string;
  /** Page file, relative to the project root. */
  file: string;
  params: string[];
  client: boolean;
  /** Server actions this screen can reach (page -> hooks/components -> action). */
  actions: ActionInfo[];
  /**
   * Plain server-side functions a server component calls to read data (a module that is not 'use server' but runs a query).
   * Apps that read through server components have nothing on the wire for these, so they are the other half of the contract.
   */
  reads: ActionInfo[];
  /** Every process.env name read in any file the screen reaches. */
  env: string[];
};

const PAGE_RE = /^app\/(?:(.*)\/)?page\.(?:tsx|ts|jsx|js)$/;

/** "app/(g)/a/[id]/page.tsx" -> "/a/[id]"; null when the file is not a page. */
export function routeFromFile(rel: string): string | null {
  const m = PAGE_RE.exec(rel.split(path.sep).join("/"));
  if (!m) return null;
  const segs = (m[1] ?? "").split("/").filter(Boolean);
  if (segs.some((s) => s.startsWith("@"))) return null; // parallel route slot
  const visible = segs.filter((s) => !(s.startsWith("(") && s.endsWith(")")));
  return "/" + visible.join("/");
}

function paramsOf(route: string): string[] {
  return [...route.matchAll(/\[(?:\.\.\.)?([^\]/]+)\]/g)].map((m) => m[1]!.replace(/^\.\.\./, ""));
}

function findPages(root: string): string[] {
  const appDir = path.join(root, "app");
  if (!existsSync(appDir)) return [];
  return (readdirSync(appDir, { recursive: true }) as string[])
    .map((f) => path.join("app", f))
    .filter((f) => !f.includes("node_modules") && !f.includes(`${path.sep}.next${path.sep}`))
    .filter((f) => routeFromFile(f) !== null);
}

const hasDirective = (sf: SourceFile, directive: string) =>
  sf
    .getStatements()
    .slice(0, 3)
    .some((s) => s.getKind() === SyntaxKind.ExpressionStatement && /^["']/.test(s.getText()) && s.getText().includes(directive));

const uniq = (xs: string[]) => [...new Set(xs)].sort();
const envIn = (text: string) => uniq([...text.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]!).filter((n) => n !== "NODE_ENV"));
const tablesIn = (text: string) =>
  uniq([
    ...[...text.matchAll(/\.from\(\s*["'`]([^"'`]+)["'`]\s*\)/g)].map((m) => m[1]!),
    ...[...text.matchAll(/\.rpc\(\s*["'`]([^"'`]+)["'`]/g)].map((m) => `rpc:${m[1]}`),
    // Raw SQL in a tagged template: tables after FROM, JOIN, INTO and UPDATE.
    ...[...text.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1]!.toLowerCase()).filter((t) => !SQL_WORDS.has(t)),
  ]);

const SQL_WORDS = new Set(["select", "set", "where", "values", "only", "lateral", "distinct"]);
/** A module that runs queries itself: a tagged SQL template (sql`...`) or a Supabase-style .from('table'). */
const runsQueries = (sf: SourceFile) => /\bsql\s*(?:<[^`]*?>)?\s*`/.test(sf.getFullText()) || /\.from\(\s*["'`]/.test(sf.getFullText());

export function inventory(root: string, opts: { routes?: string[]; maxFiles?: number } = {}): Screen[] {
  const rootAbs = path.resolve(root);
  const tsconfig = path.join(rootAbs, "tsconfig.json");
  const project = new Project({
    ...(existsSync(tsconfig) ? { tsConfigFilePath: tsconfig } : {}),
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  const rel = (f: string) => path.relative(rootAbs, f).split(path.sep).join("/");
  const inRoot = (f: string) => f.startsWith(rootAbs + path.sep) && !f.includes(`${path.sep}node_modules${path.sep}`);
  const maxFiles = opts.maxFiles ?? 400;

  const screens: Screen[] = [];
  for (const file of findPages(rootAbs)) {
    const route = routeFromFile(file)!;
    if (opts.routes && !opts.routes.includes(route)) continue;

    const page = project.addSourceFileAtPath(path.join(rootAbs, file));
    const visited = new Set<string>();
    const actions = new Map<string, ActionInfo>();
    const reads = new Map<string, ActionInfo>();
    const envs = new Set<string>();

    const visit = (sf: SourceFile) => {
      const p = sf.getFilePath();
      if (visited.has(p) || visited.size >= maxFiles) return;
      visited.add(p);
      envIn(sf.getFullText()).forEach((e) => envs.add(e));

      const decls = [
        ...sf.getImportDeclarations().map((d) => ({ spec: d.getModuleSpecifierValue(), names: d.getNamedImports().map((n) => n.getName()), d })),
        ...sf.getExportDeclarations().filter((d) => d.getModuleSpecifierValue()).map((d) => ({ spec: d.getModuleSpecifierValue()!, names: [] as string[], d })),
      ];
      for (const { spec, names, d } of decls) {
        if (!(spec.startsWith(".") || spec.startsWith("@/"))) continue;
        let target: SourceFile | undefined;
        try {
          target = d.getModuleSpecifierSourceFile();
        } catch {
          target = undefined;
        }
        if (!target) {
          // dependency resolution is off, so resolve and load the file ourselves
          const abs = resolveSpecifier(rootAbs, sf.getFilePath(), spec);
          if (abs) target = project.addSourceFileAtPathIfExists(abs);
        }
        if (!target || !inRoot(target.getFilePath())) continue;
        // Imports made by a server module are server-to-server calls, not something a screen can invoke.
        if (hasDirective(target, "use server") && !hasDirective(sf, "use server")) {
          for (const name of names) {
            const info = actionInfo(target, name, rel(target.getFilePath()));
            if (info) actions.set(`${info.file}#${name}`, info);
          }
        } else if (!hasDirective(target, "use server") && !hasDirective(sf, "use server") && !hasDirective(sf, "use client") && runsQueries(target)) {
          for (const name of names) {
            const info = actionInfo(target, name, rel(target.getFilePath()));
            if (info && info.tables.length) reads.set(`${info.file}#${name}`, info);
          }
        }
        visit(target);
      }
    };
    visit(page);

    screens.push({
      route,
      file: rel(page.getFilePath()),
      params: paramsOf(route),
      client: hasDirective(page, "use client"),
      actions: [...actions.values()].sort((a, b) => a.name.localeCompare(b.name)),
      reads: [...reads.values()].sort((a, b) => a.name.localeCompare(b.name)),
      env: [...envs].sort(),
    });
  }
  return screens.sort((a, b) => a.route.localeCompare(b.route));
}

function actionInfo(sf: SourceFile, name: string, file: string): ActionInfo | null {
  const decl = sf.getExportedDeclarations().get(name)?.[0];
  // A type or interface can be imported from a 'use server' module; only something callable is an action.
  if (!decl || decl.getKind() === SyntaxKind.TypeAliasDeclaration || decl.getKind() === SyntaxKind.InterfaceDeclaration) return null;
  const text = decl.getText();
  return { name, file, tables: tablesIn(text), env: envIn(text) };
}

const EXTS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"];
function resolveSpecifier(root: string, from: string, spec: string): string | undefined {
  const base = spec.startsWith("@/") ? path.join(root, spec.slice(2)) : path.resolve(path.dirname(from), spec);
  for (const e of EXTS) {
    const c = base + e;
    if (existsSync(c) && !c.endsWith(path.sep) && /\.[jt]sx?$/.test(c)) return c;
  }
  return undefined;
}
