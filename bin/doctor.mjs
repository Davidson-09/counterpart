import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const has = (cmd, args = ["--version"]) => { try { execFileSync(cmd, args, { stdio: "ignore" }); return true; } catch { return false; } };

/** Looks at this machine without changing it or using the network. Prints a checklist; returns 1 if something required is missing. */
export async function doctor({ args }) {
  const checks = [];
  const add = (name, ok, fix, optional = false) => checks.push({ name, ok, ...(ok ? {} : { fix }), ...(optional ? { optional: true } : {}) });
  add("node 22 or newer", Number(process.versions.node.split(".")[0]) >= 22, "Install Node 22 or newer from https://nodejs.org");
  add("git", has("git"), "Install git (the agents work in their own git workspace)");
  let tsx = true; try { import.meta.resolve("tsx"); } catch { tsx = false; }
  add("tsx (runs the factory's scripts)", tsx, "Run npm install inside the counterpart folder");
  let browser = false;
  try { const { chromium } = await import("@playwright/test"); browser = existsSync(chromium.executablePath()); } catch { /* not installed */ }
  add("browser for recording (Chromium)", browser, "Run: npx playwright install chromium (a one-time download of about 150 MB)");
  add("an AI coding tool (claude, codex, gemini or aider)", ["claude", "codex", "gemini", "aider"].some((t) => has(t)), "Install one of them; the factory asks it to write the mobile screens", true);
  add("docker (optional, for the safer sandbox)", has("docker"), "Optional: install Docker if you want agents to run in a container", true);
  add("swift compiler (optional)", has("swiftc", ["--version"]), "Optional: only needed to check Swift screens (install Xcode or its command line tools)", true);
  add("kotlin compiler (optional)", has("kotlinc", ["-version"]) || existsSync("/Applications/Android Studio.app/Contents/plugins/Kotlin/kotlinc/bin/kotlinc"), "Optional: only needed to check Kotlin screens (install Android Studio)", true);
  if (args.includes("--json")) { console.log(JSON.stringify(checks, null, 2)); }
  else {
    for (const c of checks) console.log(`${c.ok ? "ok     " : c.optional ? "skip   " : "MISSING"}  ${c.name}${c.ok ? "" : `\n         ${c.fix}`}`);
    const bad = checks.filter((c) => !c.ok && !c.optional);
    console.log(bad.length ? `\n${bad.length} required thing${bad.length === 1 ? " is" : "s are"} missing.` : "\nEverything required is here.");
  }
  return checks.some((c) => !c.ok && !c.optional) ? 1 : 0;
}
