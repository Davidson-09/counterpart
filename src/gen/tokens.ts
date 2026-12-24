export type Tokens = { color: Record<string, string>; radius?: string; unresolved: string[] };

/** Read design tokens from the `:root` block of a Tailwind v4 / shadcn style CSS file. */
export function extractTokens(css: string): Tokens {
  const start = css.search(/:root\s*\{/);
  const decls = new Map<string, string>();
  if (start >= 0) {
    let depth = 0;
    let i = css.indexOf("{", start);
    const bodyStart = i + 1;
    for (; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) break;
    }
    for (const m of css.slice(bodyStart, i).matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) decls.set(m[1]!, m[2]!.trim());
  }
  const resolve = (name: string, seen = new Set<string>()): string | undefined => {
    if (seen.has(name)) return undefined;
    seen.add(name);
    const v = decls.get(name);
    if (v === undefined) return undefined;
    if (/^#[0-9a-f]{3,8}$/i.test(v)) return v.toLowerCase();
    const ref = /^var\(--([a-z0-9-]+)\)$/i.exec(v);
    return ref ? resolve(ref[1]!, seen) : undefined;
  };
  const out: Tokens = { color: {}, unresolved: [] };
  for (const [name, value] of decls) {
    if (name === "radius") out.radius = value;
    else {
      const c = resolve(name);
      if (c) out.color[name] = c;
      else out.unresolved.push(name);
    }
  }
  return out;
}

export function tokensToTs(t: Tokens): string {
  const colors = Object.entries(t.color).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join("\n");
  return `// Generated from the web app's design tokens. Do not edit.\nexport const colors = {\n${colors}\n} as const;\n${t.radius ? `export const radius = ${JSON.stringify(t.radius)};\n` : ""}`;
}
