import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const guard = path.resolve(__dirname, "../src/web/guard.cjs");
const run = (code: string, env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ["--require", guard, "-e", code], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 20000 });

describe("clock", () => {
  it("starts at the fixed instant", () => {
    const r = run("console.log(new Date().toISOString().slice(0,16), new Date().getFullYear(), Date.now() > 0)");
    expect(r.stdout.trim()).toBe("2026-06-15T10:00 2026 true");
  });
  it("keeps ticking so timers and timeouts still behave", () => {
    const r = run("const a=Date.now(); setTimeout(()=>console.log(Date.now()-a >= 40), 60)");
    expect(r.stdout.trim()).toBe("true");
  });
  it("honours an override", () => {
    const r = run("console.log(new Date().toISOString().slice(0,10))", { CP_FIXED_NOW: "2030-03-15T08:00:00Z" });
    expect(r.stdout.trim()).toBe("2030-03-15");
  });
  it("leaves explicit dates alone", () => {
    const r = run("console.log(new Date('2020-01-02T03:04:05Z').toISOString(), Date.UTC(2020,0,1))");
    expect(r.stdout.trim()).toBe("2020-01-02T03:04:05.000Z 1577836800000");
  });
});

describe("network guard", () => {
  it("blocks fetch to a non-loopback host with a recognisable error", () => {
    const r = run("fetch('https://example.com/x').catch(e=>console.log(e.message))");
    expect(r.stdout).toContain("COUNTERPART_NETWORK_BLOCKED");
    expect(r.stdout).toContain("example.com");
  });
  it("blocks raw http requests too", () => {
    const r = run("const q=require('http').get('http://example.com/'); q.on('error',e=>console.log(e.message))");
    expect(r.stdout).toContain("COUNTERPART_NETWORK_BLOCKED");
  });
  it("allows loopback", () => {
    const r = run(`const s=require('http').createServer((q,res)=>res.end('hi')).listen(0,'127.0.0.1',async()=>{const t=await (await fetch('http://127.0.0.1:'+s.address().port)).text();console.log(t);s.close()})`);
    expect(r.stdout.trim()).toBe("hi");
  });
  it("logs each blocked attempt for the harness to assert on", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cp-guard-"));
    const log = path.join(dir, "blocked.log");
    run("fetch('https://api.brevo.com/v3/smtp/email').catch(()=>{})", { CP_BLOCK_LOG: log });
    expect(existsSync(log)).toBe(true);
    expect(readFileSync(log, "utf8")).toContain("api.brevo.com");
  });
});

describe("stand-in services", async () => {
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const seen: { host: string; url: string; method: string }[] = [];
  const sockets = new Set<number>();
  const srv = createServer((req, res) => { sockets.add(req.socket.remotePort ?? 0); seen.push({ host: String(req.headers["x-cp-host"]), url: req.url ?? "", method: req.method ?? "" }); res.setHeader("content-type", "application/json"); res.end('{"ok":true}'); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  const { afterAll, beforeEach } = await import("vitest");
  afterAll(() => srv.close());
  beforeEach(() => { seen.length = 0; sockets.clear(); });
  const runAsync = (code: string, env: Record<string, string>) => new Promise<string>((resolve) => {
    const c = spawn(process.execPath, ["--require", guard, "-e", code], { env: { ...process.env, ...env } });
    let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d)); c.on("close", () => resolve(out));
  });
  const services = JSON.stringify({ "api.stripe.com": `127.0.0.1:${port}` });

  it("sends https.request for a claimed host to the stand-in over plain http, naming the real host", async () => {
    const out = await runAsync("const q=require('https').request({host:'api.stripe.com',path:'/v1/prices',method:'GET',agent:new (require('https').Agent)()},r=>{let t='';r.on('data',d=>t+=d);r.on('end',()=>console.log(t))});q.end()", { CP_SERVICES: services });
    expect(out).toContain('{"ok":true}');
    expect(seen).toEqual([{ host: "api.stripe.com", url: "/v1/prices", method: "GET" }]);
  });
  it("covers https.get, an https URL string, and fetch", async () => {
    const out = await runAsync(`
      require('https').get('https://api.stripe.com/v1/a', r=>r.resume());
      require('https').request('https://api.stripe.com/v1/b?x=1', {method:'POST'}, r=>r.resume()).end();
      fetch('https://api.stripe.com/v1/c').then(r=>r.json()).then(j=>console.log(JSON.stringify(j)));`, { CP_SERVICES: services });
    expect(out).toContain('{"ok":true}');
    await new Promise((r) => setTimeout(r, 200));
    expect(seen.map((s) => `${s.method} ${s.url}`).sort()).toEqual(["GET /v1/a", "GET /v1/c", "POST /v1/b?x=1"]);
    expect(seen.every((s) => s.host === "api.stripe.com")).toBe(true);
  });
  it("a client that waits for the secure-connection event before sending (as Stripe's does) still gets through", async () => {
    const out = await runAsync(`
      const https = require('https');
      const q = https.request({ host: 'api.stripe.com', path: '/v1/prices', method: 'GET', agent: new https.Agent({ keepAlive: true }) }, (r) => { let t = ''; r.on('data', (d) => t += d); r.on('end', () => console.log('GOT ' + t)); });
      q.once('socket', (s) => { if (s.connecting) s.once('secureConnect', () => { q.write(''); q.end(); }); else { q.write(''); q.end(); } });`, { CP_SERVICES: services });
    expect(out).toContain('GOT {"ok":true}');
    expect(seen).toEqual([{ host: "api.stripe.com", url: "/v1/prices", method: "GET" }]);
  });
  it("never reuses a pooled connection for a stand-in, so an idle one closed by the server cannot fail a later call", async () => {
    await runAsync(`
      const https = require('https'); const go = (p) => new Promise((r) => https.get({ host: 'api.stripe.com', path: p }, (res) => { res.resume(); res.on('end', r); }));
      go('/a').then(() => go('/b')).then(() => go('/c'));`, { CP_SERVICES: services });
    expect(seen).toHaveLength(3);
    expect(sockets.size).toBe(3);
  });
  it("still blocks a host nobody claimed", async () => {
    const out = await runAsync("fetch('https://example.com/x').catch(e=>console.log(e.message))", { CP_SERVICES: services });
    expect(out).toContain("COUNTERPART_NETWORK_BLOCKED");
    expect(seen).toEqual([]);
  });
  it("in discovery an unclaimed host goes to the recorder instead, keeping its name", async () => {
    const out = await runAsync("fetch('https://api.resend.com/emails',{method:'POST'}).then(r=>r.json()).then(j=>console.log(JSON.stringify(j)))", { CP_SERVICES: "{}", CP_DISCOVER_URL: `127.0.0.1:${port}` });
    expect(out).toContain('{"ok":true}');
    expect(seen).toEqual([{ host: "api.resend.com", url: "/emails", method: "POST" }]);
  });
  it("leaves loopback requests alone", async () => {
    const out = await runAsync(`fetch('http://127.0.0.1:${port}/direct').then(r=>r.json()).then(j=>console.log(JSON.stringify(j)))`, { CP_SERVICES: services });
    expect(out).toContain('{"ok":true}');
    expect(seen[0]!.host).toBe("undefined");
  });
});
