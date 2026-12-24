// Pure helpers for the phone view: no React Native in here, so they are tested headless.
// Structural types, so this file stands alone (it is the same shape as UiNode and RouteDef in ../protocol).
type NodeLike = { role: string; name?: string; value?: string; onFill?: unknown };
type RouteLike = { pattern: string };

export type Kind = "heading" | "text" | "button" | "link" | "input" | "toggle" | "image" | "separator" | "container";

const TEXT = new Set(["paragraph", "text", "status", "alert", "StaticText", "caption", "code", "strong", "emphasis"]);
const BUTTON = new Set(["button", "menuitem", "tab"]);
const INPUT = new Set(["textbox", "searchbox", "spinbutton"]);
const TOGGLE = new Set(["checkbox", "radio", "switch"]);

/** What a node should look like on the phone. Anything that takes typed text is an input, whatever it is called. */
export function kindOf(n: NodeLike): Kind {
  if (n.onFill || INPUT.has(n.role)) return "input";
  if (n.role === "heading") return "heading";
  if (TEXT.has(n.role)) return "text";
  if (BUTTON.has(n.role)) return "button";
  if (n.role === "link") return "link";
  if (TOGGLE.has(n.role)) return "toggle";
  if (n.role === "img" || n.role === "image") return "image";
  if (n.role === "separator") return "separator";
  return "container";
}

export const labelOf = (n: NodeLike): string => n.name ?? n.value ?? "";

/** The screens that need no id, home first: what the menu offers. */
export function topLevelRoutes(routes: RouteLike[]): string[] {
  return routes.map((r) => r.pattern).filter((p) => !p.includes("[")).sort((a, b) => (a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b)));
}

export function routeTitle(route: string): string {
  if (route === "/") return "Home";
  const word = (s: string) => { const t = s.replace(/[-_]+/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
  return route.split("/").filter(Boolean).map(word).join(" / ");
}

/** Room to leave above the app so the top bar clears the phone's clock and battery. React Native's SafeAreaView only does this on iPhone, so on Android we add the status bar's height ourselves. */
export function topInset(os: string, statusBarHeight: number | null | undefined): number {
  return os === "android" && typeof statusBarHeight === "number" && statusBarHeight > 0 ? statusBarHeight : 0;
}
