import { afterAll, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { scaffoldRig } from "../src/rig/scaffold";
import { kindOf, labelOf, topLevelRoutes, routeTitle, topInset } from "../templates/expo-shell/src/view/roles";
import { createNavigator } from "../templates/expo-shell/src/view/navigator";
import { annotate } from "../templates/expo-shell/src/view/annotate";

// The router is the factory's own: load it from a scaffolded rig, the way the gates do.
type UiNode = { role: string; name?: string; value?: string; children?: UiNode[]; onTap?: () => void | Promise<void>; onFill?: (v: string) => void | Promise<void> };
type RouteDef = { pattern: string; create(ctx: { navigate(r: string): void }): { view(): UiNode[] } };
const rigDir = mkdtempSync(path.join(os.tmpdir(), "rig-"));
writeFileSync(path.join(rigDir, "t.css"), ":root { --primary: #123456; }");
scaffoldRig(path.join(rigDir, "r"), { contractPath: path.resolve(__dirname, "fixtures/slice-home/contract.openapi.json"), tokensCssPath: path.join(rigDir, "t.css"), name: "t" });
const { createApp } = (await import(/* @vite-ignore */ pathToFileURL(path.join(rigDir, "r/src/app.ts")).href)) as { createApp: (o: any) => any };
afterAll(() => rmSync(rigDir, { recursive: true, force: true }));

describe("which kind of phone view an on-screen item becomes", () => {
  it("maps the web's accessibility roles to a small set of kinds", () => {
    const k = (role: string, extra: Partial<UiNode> = {}) => kindOf({ role, ...extra });
    expect(k("heading")).toBe("heading");
    for (const r of ["paragraph", "text", "status", "alert", "StaticText"]) expect(k(r), r).toBe("text");
    for (const r of ["button", "menuitem", "tab"]) expect(k(r), r).toBe("button");
    expect(k("link")).toBe("link");
    for (const r of ["textbox", "searchbox", "spinbutton"]) expect(k(r), r).toBe("input");
    for (const r of ["checkbox", "radio", "switch"]) expect(k(r), r).toBe("toggle");
    expect(k("img")).toBe("image"); expect(k("separator")).toBe("separator");
    for (const r of ["main", "navigation", "banner", "list", "listitem", "table", "row", "cell", "form", "region", "dialog", "generic", "somethingnew"]) expect(k(r), r).toBe("container");
  });
  it("anything that takes typed text is an input, whatever its role; a heading or paragraph with a tap handler is still text", () => {
    expect(kindOf({ role: "combobox", onFill: () => {} })).toBe("input");
    expect(kindOf({ role: "generic", onFill: () => {} })).toBe("input");
    expect(kindOf({ role: "heading", onTap: () => {} } as never)).toBe("heading");
  });
  it("a label is the name, or the value when there is no name", () => {
    expect(labelOf({ role: "button", name: "Save" })).toBe("Save");
    expect(labelOf({ role: "textbox", value: "hi" })).toBe("hi");
    expect(labelOf({ role: "img" })).toBe("");
  });
  it("the menu lists the screens that need no id, home first, with readable titles", () => {
    const routes = [{ pattern: "/pricing" }, { pattern: "/dashboard/activity" }, { pattern: "/" }, { pattern: "/items/[id]" }, { pattern: "/dashboard" }] as RouteDef[];
    expect(topLevelRoutes(routes)).toEqual(["/", "/dashboard", "/dashboard/activity", "/pricing"]);
    expect(routeTitle("/")).toBe("Home"); expect(routeTitle("/dashboard/activity")).toBe("Dashboard / Activity"); expect(routeTitle("/sign-in")).toBe("Sign in");
  });
});

describe("going back", () => {
  const routes: RouteDef[] = [
    { pattern: "/", create: (ctx) => ({ view: () => [{ role: "button", name: "Next", onTap: () => ctx.navigate("/b") }] }) },
    { pattern: "/b", create: (ctx) => ({ view: () => [{ role: "button", name: "Onward", onTap: () => ctx.navigate("/c") }, { role: "heading", name: "B" }] }) },
    { pattern: "/c", create: () => ({ view: () => [{ role: "heading", name: "C" }] }) },
  ];
  const make = () => { const app = createApp({ api: {} as never, routes, now: () => new Date("2027-01-01") }); return { app, nav: createNavigator(app) }; };
  const tapFirst = async (app: any) => { await app.view()[0]!.onTap!(); await app.idle(); };

  it("remembers every screen it passes through, including ones a screen sent the person to itself", async () => {
    const { app, nav } = make();
    await nav.go("/"); expect(nav.canGoBack()).toBe(false);
    await tapFirst(app); nav.sync();
    expect(app.route).toBe("/b"); expect(nav.canGoBack()).toBe(true);
    await tapFirst(app); nav.sync();
    expect(nav.stack()).toEqual(["/", "/b", "/c"]);
  });
  it("back returns to the screen before, and again, until the start", async () => {
    const { app, nav } = make();
    await nav.go("/"); await tapFirst(app); nav.sync(); await tapFirst(app); nav.sync();
    await nav.back(); expect(app.route).toBe("/b");
    await nav.back(); expect(app.route).toBe("/"); expect(nav.canGoBack()).toBe(false);
    await nav.back(); expect(app.route).toBe("/");
  });
  it("choosing a screen from the menu starts a fresh trail there", async () => {
    const { app, nav } = make();
    await nav.go("/"); await tapFirst(app); nav.sync();
    await nav.go("/c", { fresh: true });
    expect(app.route).toBe("/c"); expect(nav.stack()).toEqual(["/c"]);
  });
  it("syncing twice on the same screen adds nothing", async () => {
    const { app, nav } = make();
    await nav.go("/"); nav.sync(); nav.sync(); expect(nav.stack()).toEqual(["/"]); void app;
  });
});

describe("keeping the top bar clear of the phone's clock and battery", () => {
  it("adds room above the app on Android, where the built-in safe area does nothing", () => {
    expect(topInset("android", 24)).toBe(24);
    expect(topInset("android", 38.5)).toBe(38.5);
  });
  it("adds nothing on iPhone (the built-in safe area already works) or when the height is unknown", () => {
    expect(topInset("ios", 47)).toBe(0);
    expect(topInset("web", 20)).toBe(0);
    expect(topInset("android", undefined)).toBe(0);
    expect(topInset("android", null)).toBe(0); // React Native can also answer "no value"
    expect(topInset("android", -5)).toBe(0);
  });
});

describe("filling in what the screens do not say: outside links, pictures and line breaks", () => {
  const hints = {
    links: { "Deploy your own": "https://vercel.com/x", "Docs": "https://docs.example/" },
    lines: { "$ a $ b": ["$ a", "$ b"] },
    media: { "/": [{ svg: "<svg/>", width: 24, height: 24 }, { src: "https://x/y.png", width: 40, height: 20 }] },
  };
  const opened: string[] = [];
  const open = (u: string) => { opened.push(u); };
  type N = { role: string; name?: string; children?: N[]; onTap?: () => void; lines?: string[]; media?: unknown };
  const run = (nodes: N[], route = "/") => annotate(nodes as never, hints, route, open) as unknown as N[];

  it("makes the button inside a link open the link's address", () => {
    opened.length = 0;
    const out = run([{ role: "link", name: "Deploy your own", children: [{ role: "button", name: "Deploy your own" }] }]);
    out[0]!.children![0]!.onTap!();
    expect(opened).toEqual(["https://vercel.com/x"]);
    expect(out[0]!.onTap).toBeUndefined(); // the link stays a plain wrapper, so the button is what is drawn
  });
  it("makes a plain link open its address", () => {
    opened.length = 0;
    run([{ role: "link", name: "Docs" }])[0]!.onTap!();
    expect(opened).toEqual(["https://docs.example/"]);
  });
  it("leaves alone anything that already does something, and links it knows nothing about", () => {
    const own = () => undefined;
    const out = run([{ role: "link", name: "Docs", onTap: own }, { role: "link", name: "Pricing" }, { role: "button", name: "Docs" }]);
    expect(out[0]!.onTap).toBe(own);
    expect(out[1]!.onTap).toBeUndefined();
    expect(out[2]!.onTap).toBeUndefined(); // a button that is not inside a link is not a link
  });
  it("gives text its lines when the page broke it itself", () => {
    const out = run([{ role: "text", name: "$ a $ b" }, { role: "paragraph", name: "some other text" }]);
    expect(out[0]!.lines).toEqual(["$ a", "$ b"]);
    expect(out[1]!.lines).toBeUndefined();
  });
  it("gives each picture the one the web showed, in order, per screen", () => {
    const tree = [{ role: "img" }, { role: "heading", name: "x" }, { role: "group", children: [{ role: "img" }] }];
    const out = run(tree);
    expect(out[0]!.media).toEqual({ svg: "<svg/>", width: 24, height: 24 });
    expect(out[2]!.children![0]!.media).toEqual({ src: "https://x/y.png", width: 40, height: 20 });
    expect(run(tree, "/other")[0]!.media).toBeUndefined(); // another screen has no pictures recorded
  });
  it("does not guess when the screen has a different number of pictures than the web page had", () => {
    expect(run([{ role: "img" }])[0]!.media).toBeUndefined();
  });
  it("keeps the picture order when a picture sits inside a link", () => {
    const out = run([{ role: "link", name: "Docs", children: [{ role: "img" }] }, { role: "img" }]);
    expect(out[0]!.children![0]!.media).toEqual({ svg: "<svg/>", width: 24, height: 24 });
    expect(out[1]!.media).toEqual({ src: "https://x/y.png", width: 40, height: 20 });
  });
  it("does not change the nodes it was given", () => {
    const tree: N[] = [{ role: "link", name: "Docs" }];
    run(tree);
    expect(tree[0]!.onTap).toBeUndefined();
  });
});
