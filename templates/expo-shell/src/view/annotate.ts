// Fills in what a screen's description does not say, from what the factory recorded on the web (src/hints.ts):
// where an outside link goes, how a picture looks, where a block of text breaks into lines.
// Pure (no React Native in here), so it is tested headless. It never changes the nodes it is given.
export type Media = { svg?: string; src?: string; alt?: string; width?: number; height?: number; box?: { width: number; height: number; background: string; radius: number } };
export type HintsLike = { links: Record<string, string>; lines: Record<string, string[]>; media: Record<string, Media[]> };
type NodeLike = { role: string; name?: string; children?: NodeLike[]; onTap?: () => void | Promise<void> };
export type Annotated<N extends NodeLike> = N & { lines?: string[]; media?: Media; children?: Annotated<N>[] };

const TEXT = new Set(["paragraph", "text", "status", "alert", "StaticText", "caption", "code"]);
const BUTTON = new Set(["button", "menuitem", "tab"]);

const countImages = (ns: NodeLike[]): number => ns.reduce((n, x) => n + (x.role === "img" || x.role === "image" ? 1 : 0) + (x.children ? countImages(x.children) : 0), 0);

export function annotate<N extends NodeLike>(nodes: N[], hints: HintsLike, route: string, open: (url: string) => void): Annotated<N>[] {
  const pictures = hints.media[route];
  const usePictures = !!pictures && pictures.length === countImages(nodes);
  let nextPicture = 0;

  const opener = (href: string) => () => open(href);
  /** The buttons inside a link, which do nothing of their own, open the link. */
  const wire = (ns: NodeLike[], href: string): NodeLike[] => ns.map((c) => {
    const kids = c.children ? wire(c.children, href) : undefined;
    return { ...c, ...(kids ? { children: kids } : {}), ...(BUTTON.has(c.role) && !c.onTap ? { onTap: opener(href) } : {}) };
  });

  const walk = (ns: NodeLike[]): NodeLike[] => ns.map((n) => {
    const out: NodeLike & { lines?: string[]; media?: Media } = { ...n };
    if (n.role === "img" || n.role === "image") {
      const i = nextPicture++;
      if (usePictures) out.media = pictures![i];
    } else if (n.role === "link" && !n.onTap && n.name && hints.links[n.name]) {
      const href = hints.links[n.name]!;
      if (n.children?.length) out.children = wire(n.children, href);
      else out.onTap = opener(href);
    } else if (TEXT.has(n.role) && n.name && hints.lines[n.name]) {
      out.lines = hints.lines[n.name];
    }
    if (out.children) out.children = walk(out.children); // always, so a picture inside a link still counts in the order
    return out;
  });
  return walk(nodes) as Annotated<N>[];
}
