import type { RouteDef, Screen, ScreenContext } from "../protocol";

/** A test screen: a counter, a text box and a button that copies. Not part of any real app. */
export const demoRoute: RouteDef = {
  pattern: "/demo",
  create(ctx: ScreenContext): Screen {
    let n = 0;
    let typed = "";
    return {
      view: () => [
        { role: "heading", name: "Demo" },
        { role: "textbox", name: "Note", value: typed, onFill: (v: string) => { typed = v; } },
        { role: "button", name: "Add", onTap: () => { n++; } },
        { role: "button", name: "Copy code", onTap: () => ctx.copy("pnpm install\npnpm dev") },
        { role: "paragraph", name: `Count: ${n}` },
        ...(typed ? [{ role: "paragraph", name: `Note: ${typed}` }] : []),
      ],
    };
  },
};
