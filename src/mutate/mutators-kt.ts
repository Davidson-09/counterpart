import type { Mutant } from "./mutators";

const short = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + "…" : s).replace(/\s+/g, " ");

/** Same length as the source, with comments and the inside of string literals blanked, so patterns only match real code. */
function mask(src: string): { code: string; strings: { start: number; end: number }[] } {
  let code = "";
  const strings: { start: number; end: number }[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (src.startsWith("//", i)) {
      while (i < src.length && src[i] !== "\n") (code += " "), i++;
    } else if (src.startsWith("/*", i)) {
      const e = src.indexOf("*/", i + 2);
      const stop = e < 0 ? src.length : e + 2;
      while (i < stop) (code += src[i] === "\n" ? "\n" : " "), i++;
    } else if (c === '"') {
      const triple = src.startsWith('"""', i);
      const start = i;
      i += triple ? 3 : 1;
      while (i < src.length && !(triple ? src.startsWith('"""', i) : src[i] === '"')) i += !triple && src[i] === "\\" ? 2 : 1;
      i += triple ? 3 : 1;
      strings.push({ start, end: i });
      code += src.slice(start, i).replace(/[^\n]/g, " ");
    } else {
      code += c;
      i++;
    }
  }
  return { code, strings };
}

/** Index of the bracket that closes the one at `open`, in masked code. */
function closeOf(code: string, open: number): number {
  const pair: Record<string, string> = { "(": ")", "{": "}" };
  const o = code[open]!;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === pair[o]) if (--depth === 0) return i;
  }
  return -1;
}

const FLIP: Record<string, string> = { "==": "!=", "!=": "==", ">=": "<", "<=": ">", "&&": "||", "||": "&&" };

/**
 * Small, deliberate mistakes in a Kotlin screen, the same kinds as for TypeScript: a changed label or route, a dropped element
 * or call, an inverted condition, a flipped comparison, a changed number. Works on text, not on a syntax tree; a mutant that
 * does not compile is counted as invalid by the gate and left out of the score.
 */
export function generateKotlinMutants(source: string): Mutant[] {
  const { code, strings } = mask(source);
  const lineOf = (pos: number) => source.slice(0, pos).split("\n").length;
  const out: Mutant[] = [];
  const add = (operator: string, description: string, start: number, end: number, replacement: string) =>
    out.push({ operator, description, line: lineOf(start), start, end, replacement });
  const headerEnd = (() => {
    const m = [...source.matchAll(/^(?:package|import)\s.*$/gm)].pop();
    return m ? m.index! + m[0].length : 0;
  })();

  for (const s of strings) {
    if (s.start < headerEnd) continue;
    const triple = source.startsWith('"""', s.start);
    const q = triple ? 3 : 1;
    const text = source.slice(s.start + q, s.end - q);
    if (!text) continue;
    const isRoute = text.startsWith("/");
    add(isRoute ? "route-literal" : "string-literal", `${isRoute ? "route" : "text"} "${short(text)}" → "${short(text)}~"`, s.end - q, s.end - q, "~");
  }

  for (const m of code.matchAll(/\bif\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const close = closeOf(code, open);
    if (close < 0) continue;
    const cond = source.slice(open + 1, close);
    add("negate-condition", `negate condition: ${short(cond.trim())}`, open + 1, close, `!(${cond})`);
  }

  for (const m of code.matchAll(/(==|!=|>=|<=|&&|\|\|)/g)) {
    const i = m.index!;
    const op = m[1]!;
    if (op === "==" && code[i - 1] === "=") continue; // part of ===
    if (op === "==" && code[i + 2] === "=") continue;
    if (op === "!=" && code[i + 2] === "=") continue;
    const logical = op === "&&" || op === "||";
    add(logical ? "swap-logical" : "flip-comparison", `${op} → ${FLIP[op]} in: ${short(source.slice(source.lastIndexOf("\n", i) + 1, source.indexOf("\n", i)).trim())}`, i, i + op.length, FLIP[op]!);
  }
  for (const m of code.matchAll(/ ([<>]) /g)) {
    const i = m.index! + 1;
    add("flip-comparison", `${m[1]} → ${m[1] === ">" ? "<=" : ">="} in: ${short(source.slice(source.lastIndexOf("\n", i) + 1, source.indexOf("\n", i)).trim())}`, i, i + 1, m[1] === ">" ? "<=" : ">=");
  }

  for (const m of code.matchAll(/(?<![\w.$"])(\d+)(?![\w.])/g)) {
    const i = m.index!;
    if (i < headerEnd) continue;
    const n = Number(m[1]);
    add("number-literal", `${n} → ${n + 1}`, i, i + m[1]!.length, String(n + 1));
  }

  // Whole-line statements that call the API, navigate, or wait on work; and whole-line nodes added to the view.
  const lines = source.split("\n");
  let pos = 0;
  for (let li = 0; li < lines.length; li++) {
    const start = pos;
    const raw = lines[li]!;
    pos += raw.length + 1;
    const cl = code.slice(start, start + raw.length);
    const t = cl.trim();
    if (!t || start < headerEnd) continue;
    const balanced = (t.match(/\(/g)?.length ?? 0) === (t.match(/\)/g)?.length ?? 0) && (t.match(/\{/g)?.length ?? 0) === (t.match(/\}/g)?.length ?? 0);
    if (!balanced) continue;
    const lead = raw.length - raw.trimStart().length;
    if (/^add\(.*\)$/.test(t) || /^[A-Za-z_.]*\s*(?:\w+\s*=\s*)?[\w.]*(?:ctx\.api\.|ctx\.navigate|\.await\(\))/.test(t) && !/^(?:if|val|var|return|else)\b/.test(t) && !/^\w+\s*=\s*\{/.test(t)) {
      const isAdd = t.startsWith("add(");
      add(isAdd ? "drop-element" : "drop-statement", `${isAdd ? "drop node" : "remove statement"}: ${short(source.slice(start, start + raw.length).trim())}`, start + lead, start + raw.length, "");
    }
  }

  return out.sort((a, b) => a.start - b.start || a.operator.localeCompare(b.operator));
}
