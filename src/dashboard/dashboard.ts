import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { costReport, readCosts } from "../cost/ledger";
import { listProposals, type Proposal } from "../sync/propose";

export type SliceView = { name: string; specs: number; specsByKind: Record<string, number>; parked: number; review: Proposal[] };
export type Dashboard = { slices: SliceView[]; cost: ReturnType<typeof costReport> };

const specFiles = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".spec.json")).sort() : []);
/** "name.form-valid.1.spec.json" -> "form-valid"; a file without that shape counts as "other". */
const kindOf = (f: string) => { const p = f.replace(/\.spec\.json$/, "").split("."); return p.length >= 3 ? p[p.length - 2]! : "other"; };

function sliceDirs(root: string): string[] {
  const out: string[] = [];
  if (existsSync(path.join(root, "phase0/specs"))) out.push(path.join(root, "phase0"));
  for (const phase of ["phase1", "phase4"]) {
    const p = path.join(root, phase);
    if (!existsSync(p)) continue;
    for (const d of readdirSync(p, { withFileTypes: true })) if (d.isDirectory() && existsSync(path.join(p, d.name, "specs"))) out.push(path.join(p, d.name));
  }
  return out;
}

/** Everything the page shows, read from the real files under `root`. */
export function collectDashboard(root: string): Dashboard {
  const slices = sliceDirs(root).map((dir): SliceView => {
    const files = specFiles(path.join(dir, "specs"));
    const byKind: Record<string, number> = {};
    for (const f of files) byKind[kindOf(f)] = (byKind[kindOf(f)] ?? 0) + 1;
    const proposed = path.join(dir, "specs-proposed");
    const review = existsSync(proposed) ? listProposals(path.join(dir, "specs"), proposed).filter((p) => p.status !== "identical") : [];
    return { name: path.basename(dir) === "phase0" ? "slice-a" : path.basename(dir), specs: files.length, specsByKind: byKind, parked: specFiles(path.join(dir, "pending-specs")).length, review };
  });
  return { slices, cost: costReport(readCosts(path.join(root, "phase7/costs.jsonl"))) };
}

/** The slices of one converted project: every folder under <projectHome>/slices, with its approved specs and what waits for approval. */
export function collectProjectSlices(projectHome: string): SliceView[] {
  const base = path.join(projectHome, "slices");
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().map((name): SliceView => {
    const dir = path.join(base, name);
    const files = specFiles(path.join(dir, "specs"));
    const byKind: Record<string, number> = {};
    for (const f of files) byKind[kindOf(f)] = (byKind[kindOf(f)] ?? 0) + 1;
    const proposed = path.join(dir, "specs-proposed");
    let review: Proposal[] = [];
    if (existsSync(proposed)) {
      try { review = listProposals(path.join(dir, "specs"), proposed).filter((p) => p.status !== "identical"); }
      catch { // a spec file that does not read as a spec must not hide the rest of the page
        const have = new Set(specFiles(path.join(dir, "specs")));
        review = specFiles(proposed).map((f) => ({ id: f.replace(/\.spec\.json$/, ""), status: have.has(f) ? ("changed" as const) : ("new" as const), change: null }));
      }
    }
    return { name, specs: files.length, specsByKind: byKind, parked: specFiles(path.join(dir, "pending-specs")).length, review };
  });
}

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const n = (x: number) => x.toLocaleString("en-US");

export function renderDashboard(d: Dashboard, now = new Date()): string {
  const totalReview = d.slices.reduce((t, s) => t + s.review.length, 0);
  const kinds = [...new Set(d.slices.flatMap((s) => Object.keys(s.specsByKind)))].sort();
  const specRows = d.slices.map((s) => `<tr><td>${esc(s.name)}</td>${kinds.map((k) => `<td>${s.specsByKind[k] ?? 0}</td>`).join("")}<td><b>${s.specs}</b></td><td>${s.parked}</td></tr>`).join("");
  const reviewRows = d.slices.flatMap((s) => s.review.map((p) => `<tr><td>${esc(s.name)}</td><td>${esc(p.id)}</td><td>${p.status === "new" ? "new spec" : "changed spec"}</td></tr>`)).join("");
  const costRows = d.cost.rows.map((r) => `<tr><td>${esc(r.slice)}</td><td>${esc(r.target)}</td><td>${esc(r.kind)}</td><td>${r.runs}</td><td>${r.green}</td><td>${n(r.tokens)}</td><td>${r.tokensPerGreen ? n(r.tokensPerGreen) : "-"}</td></tr>`).join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Counterpart dashboard</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#1c1c1c}table{border-collapse:collapse;width:100%;margin:.5rem 0 1.5rem}th,td{border-bottom:1px solid #ddd;padding:.35rem .6rem;text-align:left}th{background:#f4f4f4}.big{font-size:1.4rem}</style></head>
<body><h1>Counterpart dashboard</h1><p>Read from the files on ${esc(now.toISOString())}. Nothing here can be changed from this page.</p>
<h2>Specs by kind</h2><table><tr><th>Slice</th>${kinds.map((k) => `<th>${esc(k)}</th>`).join("")}<th>Total</th><th>Parked</th></tr>${specRows}</table>
<h2>Review queue: waiting for a name</h2><p class="big">${totalReview} spec(s) waiting for a named person to approve or reject.</p>${totalReview ? `<table><tr><th>Slice</th><th>Spec</th><th>What</th></tr>${reviewRows}</table>` : ""}
<h2>Cost per screen</h2><table><tr><th>Slice</th><th>Target</th><th>Kind</th><th>Runs</th><th>Green</th><th>Tokens</th><th>Tokens per green</th></tr>${costRows}</table>
<p class="big">Building a screen: ${d.cost.screens.tokensPerGreen ? n(d.cost.screens.tokensPerGreen) : "-"} tokens per green screen (${d.cost.screens.green} of ${d.cost.screens.runs} runs).</p>
</body></html>
`;
}
