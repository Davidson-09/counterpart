import type { Presentation } from "../trace";

export type Media = NonNullable<Presentation["media"]>[number];
/** What the phone app knows beyond the screens: where outside links go, how pictures look, where text breaks into lines. */
export type Hints = { links: Record<string, string>; lines: Record<string, string[]>; media: Record<string, Media[]> };

type SpecLike = {
  when: { do: { kind: string; route?: string } }[];
  then: { steps: { navigation: string }[] };
  presentation?: Presentation[];
};

/** Only links that leave the app the ordinary way: a script address is never kept. */
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)/i;

/**
 * Gathers the presentation details of the approved specs into one set for the app. A name that two specs share keeps the
 * first address; pictures are kept per screen (the route a step ended on), the first time that screen has any.
 */
export function buildHints(specs: SpecLike[]): Hints {
  const out: Hints = { links: {}, lines: {}, media: {} };
  for (const spec of specs) {
    let route = "/";
    spec.then.steps.forEach((step, i) => {
      const action = spec.when[i]?.do;
      route = step.navigation !== "stay" ? step.navigation : action?.kind === "open" && action.route ? action.route : route;
      const p = spec.presentation?.[i];
      if (!p) return;
      for (const l of p.links ?? []) if (SAFE_LINK.test(l.href) && !(l.name in out.links)) out.links[l.name] = l.href;
      for (const b of p.lines ?? []) if (!(b.text in out.lines)) out.lines[b.text] = b.lines;
      if (p.media?.length && !(route in out.media)) out.media[route] = p.media;
    });
  }
  return out;
}

/** The app's `src/hints.ts`. The type is written out so the file stands alone. */
export function hintsSource(h: Hints): string {
  return [
    "// Made by the factory from the approved specs: where outside links go, how pictures look, where text breaks into lines.",
    "// The screens never read this; the drawing layer (src/view) does. Do not edit: it is rebuilt with the app.",
    `export const hints: { links: Record<string, string>; lines: Record<string, string[]>; media: Record<string, { svg?: string; src?: string; alt?: string; width?: number; height?: number; box?: { width: number; height: number; background: string; radius: number } }[]> } = ${JSON.stringify(h)};`,
    "",
  ].join("\n");
}
