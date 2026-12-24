import http from "node:http";
import type { AddressInfo } from "node:net";
import { readAudit, verifyAudit, type AuditEntry } from "../audit/audit";
import { costReport, readCostsFrom } from "../cost/ledger";
import type { Board, TaskStatus } from "../fleet/board";
import type { TenantStore } from "../store/store";

/** Alert levels only: crossing one raises an alert on the page; nothing is ever stopped because of spend. */
export type Limits = { maxClaimMinutes: number; alertTokens: number };
export type Alert = { kind: "stray-edit" | "blocked-host" | "flagged-text" | "audit-chain" | "slow-task" | "repeating-task" | "spend"; severity: "severe" | "warning"; message: string; at: number };
type Chain = Awaited<ReturnType<typeof verifyAudit>>;

/** What needs a person's eyes, in plain words. Pure: the same inputs always give the same alerts. */
export function computeAlerts(i: { audit: Pick<AuditEntry, "at" | "actor" | "action" | "target">[]; chain: Chain; tasks: TaskStatus[]; spentTokens: number; limits: Limits; now: number }): Alert[] {
  const out: Alert[] = [];
  if (!i.chain.ok) out.push({ kind: "audit-chain", severity: "severe", message: `The audit log was tampered with or is missing entries: ${i.chain.why}.`, at: i.now });
  for (const e of i.audit) {
    if (e.action === "sandbox.rejected-stray-edit") out.push({ kind: "stray-edit", severity: "severe", message: `${e.actor} changed files outside its task; the result was thrown away.`, at: e.at });
    else if (e.action === "sandbox.egress-blocked") out.push({ kind: "blocked-host", severity: "warning", message: `${e.actor} tried to reach ${e.target}, which is not allowed; it was blocked.`, at: e.at });
    else if (e.action === "sandbox.untrusted-flagged") out.push({ kind: "flagged-text", severity: "warning", message: `Text that looks like instructions was found in ${e.target}; it was fenced as untrusted.`, at: e.at });
  }
  // A task claimed and then neither finished nor given back for longer than the limit.
  const claims = new Map<string, { at: number; actor: string }>();
  for (const e of i.audit) {
    if (e.action === "task.claim") claims.set(e.target, { at: e.at, actor: e.actor });
    else if (/^task\.(complete|release)$/.test(e.action)) claims.delete(e.target);
  }
  for (const [task, c] of claims) {
    const mins = (i.now - c.at) / 60_000;
    if (mins > i.limits.maxClaimMinutes) out.push({ kind: "slow-task", severity: "warning", message: `${task} has been with ${c.actor} for ${Math.round(mins)} minutes (limit ${i.limits.maxClaimMinutes}).`, at: c.at });
  }
  const taken = new Map<string, number>();
  const finished = new Set<string>();
  for (const e of i.audit) { if (e.action === "task.claim") taken.set(e.target, (taken.get(e.target) ?? 0) + 1); if (e.action === "task.complete") finished.add(e.target); }
  for (const [task, n] of taken) if (n >= 2 && !finished.has(task)) out.push({ kind: "repeating-task", severity: n >= 3 ? "severe" : "warning", message: `${task} has been taken ${n} times without finishing; it is failing${n >= 3 ? " and retrying. Stop the agents and look" : ". The run stops it after two failures"}.`, at: i.now });
  if (i.spentTokens > i.limits.alertTokens) out.push({ kind: "spend", severity: "severe", message: `Spend is ${i.spentTokens.toLocaleString("en-US")} tokens, past the alert level of ${i.limits.alertTokens.toLocaleString("en-US")}. Nothing was stopped; look at what is running.`, at: i.now });
  return out;
}

export type Monitor = { url: string; stopRequested(): boolean; close(): Promise<void> };

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Counterpart live</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:1.5rem auto;padding:0 1rem;color:#1c1c1c}h2{margin:1.2rem 0 .3rem}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:.3rem .5rem;text-align:left;font-size:14px}th{background:#f4f4f4}.ok{color:#116611}.bad{color:#a11}.sev{background:#fde8e8;border-left:4px solid #a11;padding:.4rem .6rem;margin:.3rem 0}.warn{background:#fff6dd;border-left:4px solid #c80;padding:.4rem .6rem;margin:.3rem 0}button{font:inherit;padding:.4rem .9rem}#stop.on{background:#a11;color:#fff}</style></head>
<body><h1>Counterpart live <small id="when"></small></h1>
<p><button id="stop">Stop all agents</button> <span id="stopnote"></span></p>
<div id="alerts"></div>
<h2>Tasks</h2><table id="tasks"></table>
<h2>Spend</h2><p id="spend"></p>
<h2>Audit log <span id="chain"></span></h2><table id="audit"></table>
<script>
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
async function tick() {
  const s = await (await fetch("/state")).json();
  document.getElementById("when").textContent = new Date(s.now).toLocaleTimeString();
  document.getElementById("alerts").innerHTML = s.alerts.length ? s.alerts.map((a) => '<div class="' + (a.severity === "severe" ? "sev" : "warn") + '">' + esc(a.message) + '</div>').join("") : '<p class="ok">Nothing needs attention.</p>';
  document.getElementById("tasks").innerHTML = "<tr><th>Task</th><th>State</th><th>Worker</th></tr>" + s.tasks.map((t) => "<tr><td>" + esc(t.id) + "</td><td>" + esc(t.state) + "</td><td>" + esc(t.worker ?? "") + "</td></tr>").join("");
  document.getElementById("spend").textContent = s.spentTokens.toLocaleString("en-US") + " tokens counted so far (alert at " + s.limits.alertTokens.toLocaleString("en-US") + ")";
  document.getElementById("chain").innerHTML = s.chain.ok ? '<span class="ok">chain intact, ' + s.chain.entries + " entries</span>" : '<span class="bad">CHAIN BROKEN: ' + esc(s.chain.why) + "</span>";
  document.getElementById("audit").innerHTML = "<tr><th>Time</th><th>Who</th><th>What</th><th>On</th></tr>" + s.audit.slice().reverse().map((e) => "<tr><td>" + new Date(e.at).toLocaleTimeString() + "</td><td>" + esc(e.actor) + "</td><td>" + esc(e.action) + "</td><td>" + esc(e.target) + "</td></tr>").join("");
  document.getElementById("stop").className = s.stopRequested ? "on" : "";
  document.getElementById("stopnote").textContent = s.stopRequested ? "Stop requested: agents finish their current step and take no new task." : "";
}
document.getElementById("stop").onclick = async () => { await fetch("/stop", { method: "POST" }); tick(); };
tick(); setInterval(tick, 3000);
</script></body></html>`;

/** A page on this machine only, refreshed every few seconds: tasks, recent audit events, spend, alerts, and a stop button. */
export async function startMonitor(o: { board: Pick<Board, "status">; tenant: TenantStore; port: number; limits: Limits; /** Count only spend from runs that started at or after this time (ms). Default: everything in the ledger. */ since?: number }): Promise<Monitor> {
  let stop = false;
  const state = async () => {
    const now = Date.now();
    const [tasks, audit, chain, costs] = await Promise.all([o.board.status(new Date(now)), readAudit(o.tenant), verifyAudit(o.tenant), readCostsFrom(o.tenant)]);
    const spentTokens = costReport(o.since === undefined ? costs : costs.filter((c) => Date.parse(c.startedAt) >= o.since!)).rows.reduce((t, r) => t + r.tokens, 0);
    return { now, tasks, audit: audit.slice(-50), chain, spentTokens, limits: o.limits, alerts: computeAlerts({ audit, chain, tasks, spentTokens, limits: o.limits, now }), stopRequested: stop };
  };
  const server = http.createServer(async (req, res) => {
    try {
      const port = (server.address() as AddressInfo).port;
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? "")) { res.writeHead(403).end("forbidden host"); return; }
      if (req.method === "GET" && req.url === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE); return; }
      if (req.method === "GET" && req.url === "/state") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(await state())); return; }
      if (req.method === "POST" && req.url === "/stop") {
        const origin = req.headers.origin;
        const addr = server.address() as AddressInfo;
        // Only this page may press stop: another site's form post carries its own origin.
        if (origin && origin !== `http://127.0.0.1:${addr.port}`) { res.writeHead(403).end("forbidden"); return; }
        stop = true; res.writeHead(200).end("stopping"); return;
      }
      res.writeHead(404).end("not found");
    } catch (e) { res.writeHead(500).end(String((e as Error).message)); }
  });
  await new Promise<void>((r) => server.listen(o.port, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, stopRequested: () => stop, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}
