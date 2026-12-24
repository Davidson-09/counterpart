import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export type Violation = { rule: "no-clock" | "no-network" | "no-ui-imports" | "no-device-api"; file: string; line: number; text: string };

/** Blank out comments but keep strings and line numbers, so a rule never fires on prose. */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < src.length) {
    const c = src[i]!;
    const n = src[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") out += src[++i] ?? "";
      else if (c === quote) quote = null;
      i++;
    } else if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      i++;
    } else if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) out += src[i++] === "\n" ? "\n" : " ";
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const RULES: { rule: Violation["rule"]; re: RegExp }[] = [
  { rule: "no-clock", re: /\bnew\s+Date\s*\(\s*\)|\bDate\s*\.\s*now\s*\(/ },
  { rule: "no-network", re: /\bfetch\s*\(|\bXMLHttpRequest\b|https?:\/\// },
  { rule: "no-device-api", re: /\bgeolocation\b|\bnavigator\s*\.\s*clipboard\b|\bexecCommand\b|\btoLocale(?:Date|Time)?String\b|\bIntl\s*\./ },
  { rule: "no-ui-imports", re: /\bfrom\s+["'](react|react-native|react-native-[^"']*|expo|expo-[^"']*|@expo\/[^"']*)["']|\brequire\(\s*["'](react|react-native|expo)/ },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : [];
  });
}

/** Architecture rules for `src/screens/**` (see ARCHITECTURE.md in the rig). */
export function lintScreens(rigDir: string): Violation[] {
  const out: Violation[] = [];
  const root = path.join(rigDir, "src/screens");
  for (const file of files(root)) {
    const lines = stripComments(readFileSync(file, "utf8")).split("\n");
    lines.forEach((text, i) => {
      for (const { rule, re } of RULES) if (re.test(text)) out.push({ rule, file, line: i + 1, text: text.trim() });
    });
  }
  return out;
}
