import type { Locator, Page } from "@playwright/test";
import type { Presentation, SemNode } from "../trace";
import { mainContent, parseAria } from "./aria";

/** What a person can act on right now: the open dialog if there is one (it hides the page from assistive tech), else the main region. */
export async function regionOf(page: Page, region?: (page: Page) => Locator): Promise<Locator> {
  // A custom dropdown's open list covers everything, a dialog included. (A native select has no listbox of its own.)
  const listbox = page.getByRole("listbox");
  if (await listbox.count()) return listbox.last();
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  if (await dialog.count()) return dialog.last();
  return region ? region(page) : page.locator("main").last();
}

const unquote = (s: string): string => {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};

/** Links that leave the app (web, mail, phone), from the `/url:` lines of a page snapshot. Links inside the app are the screens' own business. */
export function externalLinks(yaml: string, pageUrl: string): { name: string; href: string }[] {
  let origin = "";
  try { origin = /^https?:/i.test(pageUrl) ? new URL(pageUrl).origin : ""; } catch { /* no origin */ }
  const out: { name: string; href: string }[] = [];
  let name: string | undefined;
  for (const raw of yaml.split("\n")) {
    const line = raw.trim().replace(/^-\s+/, "");
    const link = /^link(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line);
    if (link) { name = link[1]?.replace(/\\(["\\])/g, "$1"); continue; }
    const url = /^\/url:\s*(.+)$/.exec(line);
    if (!url || !name) continue;
    const href = unquote(url[1]!);
    if (!/^(https?:\/\/|mailto:|tel:)/i.test(href)) { name = undefined; continue; }
    try { if (/^https?:/i.test(href) && origin && new URL(href).origin === origin) { name = undefined; continue; } } catch { name = undefined; continue; }
    out.push({ name, href });
    name = undefined;
  }
  return out;
}

const TEXT_ROLES = new Set(["text", "paragraph", "code", "StaticText", "caption", "status", "alert"]);

/** Text blocks the page breaks into lines itself, kept only when the tree shows them as one text item (the phone then knows where to break). */
export function textBlocks(tree: SemNode[], blocks: { flat: string; lines: string[] }[]): { text: string; lines: string[] }[] {
  const names = new Set<string>();
  const walk = (ns: SemNode[]) => { for (const n of ns) { if (TEXT_ROLES.has(n.role) && n.name) names.add(n.name.replace(/\s+/g, " ").trim()); if (n.children) walk(n.children); } };
  walk(tree);
  const seen = new Set<string>();
  const out: { text: string; lines: string[] }[] = [];
  for (const b of blocks) {
    if (!names.has(b.flat) || seen.has(b.flat)) continue;
    seen.add(b.flat);
    out.push({ text: b.flat, lines: b.lines });
  }
  return out;
}

export type DomMedia = NonNullable<Presentation["media"]>[number];

const countImgs = (tree: SemNode[]): number => tree.reduce((n, x) => n + (x.role === "img" ? 1 : 0) + (x.children ? countImgs(x.children) : 0), 0);

/** The pictures only if every picture the page lists has been found; otherwise none, so a picture is never drawn in the wrong place. */
export const mediaFor = (tree: SemNode[], found: DomMedia[]): DomMedia[] => (countImgs(tree) === found.length ? found : []);

// Runs inside the page. A string, so no build step can rewrite it.
const COLLECT = `(root) => {
  // The browser reports modern colours as lab() or oklch(); a phone cannot read those, so every colour is turned into plain rgb.
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (css) => {
    if (!css || !ctx || /^rgba?\\(\\d+, \\d+, \\d+(, [\\d.]+)?\\)$/.test(css)) return css;
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return d[3] === 255 ? "rgb(" + d[0] + ", " + d[1] + ", " + d[2] + ")" : "rgba(" + d[0] + ", " + d[1] + ", " + d[2] + ", " + Math.round(d[3] / 255 * 100) / 100 + ")";
  };
  const hiddenAt = (el) => {
    for (let e = el; e && e !== root.parentElement; e = e.parentElement) {
      if (e.getAttribute && e.getAttribute("aria-hidden") === "true") return true;
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden") return true;
    }
    return false;
  };
  const isPicture = (el) => {
    const role = el.getAttribute("role");
    if (role === "presentation" || role === "none") return false;
    if (el.tagName === "IMG") return role === "img" || el.getAttribute("alt") !== "";
    return el.tagName === "svg" || role === "img";
  };
  const all = Array.from(root.querySelectorAll('img, svg, [role="img"]')).filter((el) => isPicture(el) && !hiddenAt(el));
  const pictures = all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
  const SHAPES = "path,circle,rect,polygon,line,polyline,ellipse,g";
  const boxOf = (el) => {
    for (let e = el.parentElement, depth = 0; e && e !== root.parentElement && depth < 3; e = e.parentElement, depth++) {
      const cs = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      if (r.width > 160 || r.height > 160) return undefined; // a section, not a badge
      if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") {
        const w = Math.round(r.width), h = Math.round(r.height);
        return { width: w, height: h, background: rgb(cs.backgroundColor), radius: Math.min(Math.round(parseFloat(cs.borderTopLeftRadius) || 0), Math.round(Math.min(w, h) / 2)) };
      }
    }
    return undefined;
  };
  const media = pictures.map((el) => {
    const r = el.getBoundingClientRect();
    const size = { width: Math.round(r.width) || undefined, height: Math.round(r.height) || undefined, box: boxOf(el) };
    if (el.tagName === "IMG") return { src: el.currentSrc || el.src, alt: el.getAttribute("alt") || undefined, ...size };
    if (el.tagName.toLowerCase() === "svg") {
      const clone = el.cloneNode(true);
      const was = [el, ...Array.from(el.querySelectorAll(SHAPES))];
      const now = [clone, ...Array.from(clone.querySelectorAll(SHAPES))];
      was.forEach((a, i) => {
        const b = now[i];
        if (!b || a.tagName.toLowerCase() === "svg" || a.tagName.toLowerCase() === "g") return;
        const cs = getComputedStyle(a);
        if (!b.hasAttribute("fill") && cs.fill && cs.fill !== "none") b.setAttribute("fill", rgb(cs.fill));
        if (!b.hasAttribute("stroke") && cs.stroke && cs.stroke !== "none") { b.setAttribute("stroke", rgb(cs.stroke)); b.setAttribute("stroke-width", cs.strokeWidth); }
      });
      // Their computed colours are now attributes, so the page's own styling (which a phone cannot read) is dropped.
      clone.removeAttribute("class"); clone.removeAttribute("style");
      clone.querySelectorAll("*").forEach((b) => { b.removeAttribute("class"); b.removeAttribute("style"); });
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      if (size.width) clone.setAttribute("width", String(size.width));
      if (size.height) clone.setAttribute("height", String(size.height));
      let svg = clone.outerHTML.split("currentColor").join(rgb(getComputedStyle(el).color));
      if (svg.length > 30000) svg = undefined;
      return { svg, alt: el.getAttribute("aria-label") || undefined, ...size };
    }
    return { alt: el.getAttribute("aria-label") || undefined, ...size };
  });
  const blocks = [];
  root.querySelectorAll("div,p,pre,li,td,span,section,article,ul,ol,code,blockquote").forEach((el) => {
    if (blocks.length >= 300) return;
    const t = el.innerText;
    if (!t || t.indexOf("\\n") < 0) return;
    const lines = t.split("\\n").map((s) => s.trim()).filter(Boolean);
    if (lines.length >= 2) blocks.push({ flat: lines.join(" ").replace(/\\s+/g, " ").trim(), lines });
  });
  return { media, blocks };
}`;

/** The page's main region as the usual compared tree, plus the presentation details that sit beside it. */
export async function observeMain(page: Page, region?: (page: Page) => Locator, pageUrl?: string): Promise<{ semantic: SemNode[]; presentation: Presentation; yaml: string }> {
  const loc = await regionOf(page, region);
  const yaml = await loc.ariaSnapshot();
  const semantic = mainContent(parseAria(yaml));
  const presentation: Presentation = {};
  try {
    const dom = (await loc.evaluate((root, src) => (0, eval)(src)(root), COLLECT)) as { media: DomMedia[]; blocks: { flat: string; lines: string[] }[] };
    const links = externalLinks(yaml, pageUrl ?? page.url());
    const media = mediaFor(semantic, dom.media.map((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined && v !== null)) as DomMedia));
    const lines = textBlocks(semantic, dom.blocks);
    if (links.length) presentation.links = links;
    if (media.length) presentation.media = media;
    if (lines.length) presentation.lines = lines;
  } catch (e) { if (process.env.COUNTERPART_DEBUG) console.error("presentation:", e); /* the page changed under us: the tree is still good, the extras are only extras */ }
  return { semantic, presentation, yaml };
}
