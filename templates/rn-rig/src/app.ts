import type { Api } from "./api";
import { createIntl } from "./intl";
import type { Coordinates, RouteDef, Screen, Sem, UiNode } from "./protocol";

export type App = {
  /** The route currently shown. */
  readonly route: string;
  open(route: string): Promise<void>;
  view(): UiNode[];
  /** `view()` without handlers: the semantic tree. */
  snapshot(): Sem[];
  /** Resolves when no tracked work is pending. */
  idle(): Promise<void>;
};

function matchRoute(pattern: string, route: string): Record<string, string> | null {
  const names: string[] = [];
  const re = new RegExp("^" + pattern.replace(/\[([^\]]+)\]/g, (_, n: string) => (names.push(n), "([^/]+)")) + "$");
  const m = re.exec(route);
  return m ? Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])) : null;
}

const strip = (n: UiNode): Sem => {
  const out: Sem = { role: n.role };
  if (n.name !== undefined) out.name = n.name;
  if (n.value !== undefined) out.value = n.value;
  if (n.children?.length) out.children = n.children.map(strip);
  return out;
};

export function createApp(opts: { api: Api; routes: RouteDef[]; now: () => Date; location?: () => Promise<Coordinates | null>; copy?: (text: string) => Promise<void>; locale?: string; timeZone?: string }): App {
  const intl = createIntl(opts);
  const pending = new Set<Promise<unknown>>();
  let route = "";
  let screen: Screen | null = null;

  const track = <T,>(p: Promise<T>): Promise<T> => {
    pending.add(p);
    const done = () => pending.delete(p);
    p.then(done, done);
    return p;
  };

  async function open(r: string): Promise<void> {
    route = r;
    screen = null;
    // The most specific screen wins (/expenses/new before /expenses/[id]), whatever order the screens are listed in.
    const dynamic = (pattern: string) => (pattern.match(/\[/g) ?? []).length;
    const found = opts.routes
      .map((def, i) => ({ def, i, params: matchRoute(def.pattern, r) }))
      .filter((m): m is { def: RouteDef; i: number; params: Record<string, string> } => m.params !== null)
      .sort((a, b) => dynamic(a.def.pattern) - dynamic(b.def.pattern) || a.i - b.i)[0];
    if (!found) return;
    screen = found.def.create({ api: opts.api, params: found.params, navigate: (to) => void track(open(to)), now: opts.now, location: opts.location ?? (async () => null), copy: opts.copy ?? (async () => {}), intl, track });
    if (screen.load) await track(screen.load());
  }

  const app: App = {
    get route() {
      return route;
    },
    open: (r) => track(open(r)),
    view: () => screen?.view() ?? [],
    snapshot: () => app.view().map(strip),
    async idle() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
  return app;
}
