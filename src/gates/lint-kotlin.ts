import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { stripComments, type Violation } from "./lint";

/** The same architecture rules as the TypeScript screens, for Kotlin: no clock, no network, no UI toolkit, no device or locale API. */
const RULES: { rule: Violation["rule"]; re: RegExp }[] = [
  { rule: "no-clock", re: /\bSystem\s*\.\s*(?:currentTimeMillis|nanoTime)\b|\b(?:Instant|LocalDate|LocalDateTime|LocalTime|ZonedDateTime|OffsetDateTime|Year|YearMonth)\s*\.\s*now\s*\(|\bClock\s*\.|\bDate\s*\(\s*\)|\bCalendar\s*\.\s*getInstance/ },
  { rule: "no-network", re: /\bimport\s+java\.net\b|\bHttpClient\b|\bHttpURLConnection\b|\bOkHttp\w*|\bURL\s*\(|\bURI\s*\.|https?:\/\// },
  { rule: "no-ui-imports", re: /\bimport\s+(?:android|androidx|java\.awt|javax\.swing)\./ },
  { rule: "no-device-api", re: /\bimport\s+java\.(?:text|io)\b|\bDateTimeFormatter\b|\bSimpleDateFormat\b|\bLocale\b|\bZoneId\b|\bTimeZone\b|\bSystem\s*\.\s*(?:getenv|getProperty)\b|\.toLocale\w*\s*\(/ },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".kt") ? [p] : [];
  });
}

/** Architecture rules for the Kotlin `src/screens/**` of a rig. */
export function lintKotlinScreens(rigDir: string): Violation[] {
  const out: Violation[] = [];
  for (const file of files(path.join(rigDir, "src/screens"))) {
    stripComments(readFileSync(file, "utf8")).split("\n").forEach((text, i) => {
      for (const { rule, re } of RULES) if (re.test(text)) out.push({ rule, file, line: i + 1, text: text.trim() });
    });
  }
  return out;
}
