import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { stripComments, type Violation } from "./lint";

/** The same architecture rules as the TypeScript and Kotlin screens, for Swift: no clock, no network, no UI toolkit, no device, locale or clipboard API. */
const RULES: { rule: Violation["rule"]; re: RegExp }[] = [
  { rule: "no-clock", re: /\bDate\s*\(\s*\)|\bDate\s*\.\s*(?:now|init\s*\(\s*\))|\bCFAbsoluteTimeGetCurrent\b|\b(?:Continuous|Suspending)Clock\b|\bDispatchTime\s*\.\s*now\b|\bsystemUptime\b|\bclock_gettime\b|\bmach_absolute_time\b/ },
  { rule: "no-network", re: /\bimport\s+Network\b|\bURLSession\b|\bURLRequest\b|\bNWConnection\b|\bURL\s*\(\s*string\b|https?:\/\// },
  { rule: "no-ui-imports", re: /\bimport\s+(?:SwiftUI|UIKit|AppKit|WatchKit|Cocoa)\b/ },
  { rule: "no-device-api", re: /\bimport\s+CoreLocation\b|\bDateFormatter\b|\bISO8601DateFormatter\b|\bNumberFormatter\b|\bLocale\b|\bTimeZone\b|\bCalendar\b|\bUIPasteboard\b|\bNSPasteboard\b|\bUserDefaults\b|\bFileManager\b|\bProcessInfo\b|\.formatted\s*\(/ },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".swift") ? [p] : [];
  });
}

/** Architecture rules for the Swift `src/screens/**` of a rig. */
export function lintSwiftScreens(rigDir: string): Violation[] {
  const out: Violation[] = [];
  for (const file of files(path.join(rigDir, "src/screens"))) {
    stripComments(readFileSync(file, "utf8")).split("\n").forEach((text, i) => {
      for (const { rule, re } of RULES) if (re.test(text)) out.push({ rule, file, line: i + 1, text: text.trim() });
    });
  }
  return out;
}
