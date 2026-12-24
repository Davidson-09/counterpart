import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inventory } from "../lens/inventory";
import { planSlice } from "../planner/plan";
import { costReport, readCosts } from "../cost/ledger";

export type CliResult = { code: number; out: string };
type Config = { web: string; target: "typescript" | "kotlin" };

const USAGE = `usage:
  counterpart init <web-app-folder> [--kotlin] [--home <dir>]   remember which web app to convert
  counterpart discover [--home <dir>]                           list its screens, grouped into suggested slices
  counterpart run <slice> --routes /a,/b [--home <dir>]         write the agent task files for a slice and show expected cost`;

const flag = (a: string[], name: string): string | undefined => { const i = a.indexOf(name); return i >= 0 ? a[i + 1] : undefined; };
const positional = (a: string[]): string[] => a.filter((x, i) => !x.startsWith("--") && !(i > 0 && a[i - 1] === "--home") && !(i > 0 && a[i - 1] === "--routes"));
const fmt = (n: number) => n.toLocaleString("en-US");

function loadConfig(home: string): Config | string {
  const f = path.join(home, "counterpart.json");
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as Config) : `No ${f}. Run "counterpart init <web-app-folder>" first.`;
}

export async function runCli(argv: string[]): Promise<CliResult> {
  const [cmd, ...rest] = argv;
  const home = path.resolve(flag(rest, "--home") ?? ".counterpart");
  const pos = positional(rest);

  if (cmd === "init") {
    const web = pos[0] ? path.resolve(pos[0]) : "";
    if (!web) return { code: 2, out: USAGE };
    if (!existsSync(path.join(web, "app"))) return { code: 1, out: `${web} has no app/ folder, so it is not a Next.js app router project.` };
    mkdirSync(home, { recursive: true });
    const cfg: Config = { web, target: rest.includes("--kotlin") ? "kotlin" : "typescript" };
    writeFileSync(path.join(home, "counterpart.json"), JSON.stringify(cfg, null, 2) + "\n");
    return { code: 0, out: `Saved ${path.join(home, "counterpart.json")}. Web app: ${web}. Target: ${cfg.target}.` };
  }

  if (cmd === "discover") {
    const cfg = loadConfig(home);
    if (typeof cfg === "string") return { code: 1, out: cfg };
    const screens = inventory(cfg.web);
    const groups = new Map<string, string[]>();
    for (const s of screens) {
      const key = s.route.split("/").filter(Boolean)[0] ?? "home";
      groups.set(key, [...(groups.get(key) ?? []), s.route]);
    }
    const lines = [`${screens.length} screens in ${groups.size} suggested slices:`];
    for (const [k, rs] of groups) lines.push(`  ${k}: ${rs.join(", ")}`);
    return { code: 0, out: lines.join("\n") };
  }

  if (cmd === "run") {
    const cfg = loadConfig(home);
    if (typeof cfg === "string") return { code: 1, out: cfg };
    const slice = pos[0];
    const routes = flag(rest, "--routes")?.split(",").filter(Boolean);
    if (!slice || !routes?.length) return { code: 2, out: USAGE };
    const screens = inventory(cfg.web, { routes });
    const missing = routes.filter((r) => !screens.some((s) => s.route === r));
    if (missing.length) return { code: 1, out: `Not found in the web app: ${missing.join(", ")}` };
    const dir = path.join(home, "slices", slice);
    const plan = planSlice({ slice, screens, journeys: [], webRoot: cfg.web, dir, ...(cfg.target === "kotlin" ? { target: "kotlin" as const } : {}) });
    mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    plan.waves.forEach((wave, i) => {
      const out = cfg.target === "kotlin" ? path.join(dir, "tasks-kotlin.json") : path.join(dir, `tasks-wave${i + 1}.json`);
      writeFileSync(out, JSON.stringify(wave, null, 2) + "\n");
      lines.push(`${out}: ${wave.length} task(s)`);
    });
    const per = costReport(readCosts(path.join(home, "costs.jsonl"))).screens.tokensPerGreen;
    lines.push(per ? `Expected cost: about ${fmt(per)} tokens per screen, ${fmt(per * screens.length)} for these ${screens.length}.` : "No cost history yet, so no estimate.");
    return { code: 0, out: lines.join("\n") };
  }

  return { code: 2, out: USAGE };
}
