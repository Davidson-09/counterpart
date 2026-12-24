import type { App } from "./app";
import type { UiNode } from "./protocol";

/** The shared action vocabulary. Identical on every target. */
export type RigAction =
  | { kind: "open"; route: string }
  | { kind: "tap"; role: string; name: string; within?: string; nth?: number }
  | { kind: "fill"; role: string; name: string; value: string; nth?: number }
  | { kind: "select"; role: string; name: string; value: string; nth?: number };

type Hit = { node: UiNode; ancestors: UiNode[] };

function walk(nodes: UiNode[], ancestors: UiNode[] = [], out: Hit[] = []): Hit[] {
  for (const node of nodes) {
    out.push({ node, ancestors });
    if (node.children) walk(node.children, [...ancestors, node], out);
  }
  return out;
}

function find(app: App, role: string, name: string, within?: string): Hit[] {
  return walk(app.view()).filter(
    (h) => h.node.role === role && (h.node.name ?? "") === name && (!within || h.ancestors.some((a) => a.role === "row" && (a.name ?? "").includes(within))),
  );
}

/** Perform one action on the headless app and wait for it to settle. */
export async function perform(app: App, a: RigAction): Promise<void> {
  switch (a.kind) {
    case "open":
      await app.open(a.route);
      break;
    case "tap": {
      const hits = find(app, a.role, a.name, a.within);
      const hit = a.nth !== undefined ? (hits[a.nth]?.node.onTap ? hits[a.nth] : undefined) : hits.find((h) => h.node.onTap);
      if (!hit) throw new Error(`nothing tappable: ${a.role} '${a.name}'${a.nth !== undefined ? ` #${a.nth}` : ""}${a.within ? ` in '${a.within}'` : ""}`);
      await hit.node.onTap!();
      break;
    }
    case "fill":
    case "select": {
      const hits = find(app, a.role, a.name).filter((h) => h.node.onFill);
      const hit = hits[a.nth ?? 0];
      if (!hit) throw new Error(`nothing to ${a.kind}: ${a.role} '${a.name}' #${a.nth ?? 0}`);
      await hit.node.onFill!(a.value);
      break;
    }
  }
  await app.idle();
}
