"use strict";
/**
 * Preload for the reference web app (node --require). Two jobs:
 *  1. Fixed clock: Date starts at CP_FIXED_NOW (default 2026-06-15T10:00:00Z) and keeps ticking,
 *     so dates shown are deterministic but timers and timeouts still behave.
 *  2. Network guard: anything that is not loopback (or in CP_ALLOW_HOSTS) is refused with a
 *     recognisable error and logged to CP_BLOCK_LOG. The reference run must never leave the machine.
 *  3. Stand-in services: a request to a host listed in CP_SERVICES (JSON, host -> "127.0.0.1:port") is sent to that local
 *     stand-in over plain http, with the real host in the x-cp-host header. With CP_DISCOVER_URL set, any other host goes
 *     to the recorder there instead of being refused, so a run can learn which outside services the app calls.
 */
const net = require("node:net");
const fs = require("node:fs");

// ---- clock ----
const FIXED = Date.parse(process.env.CP_FIXED_NOW || "2026-06-15T10:00:00.000Z");
const RealDate = Date;
const realNow = RealDate.now.bind(RealDate);
const started = realNow();
const nowMs = () => FIXED + (realNow() - started);
globalThis.Date = new Proxy(RealDate, {
  construct(target, args, newTarget) {
    return Reflect.construct(target, args.length === 0 ? [nowMs()] : args, newTarget);
  },
  apply() {
    return new RealDate(nowMs()).toString();
  },
  get(target, prop, receiver) {
    if (prop === "now") return nowMs;
    return Reflect.get(target, prop, receiver);
  },
});

// ---- network guard ----
const allowed = new Set(["127.0.0.1", "::1", "localhost", "0.0.0.0", "[::1]", ...(process.env.CP_ALLOW_HOSTS || "").split(",").filter(Boolean)]);
const isAllowed = (h) => allowed.has(String(h).toLowerCase());

function blocked(host) {
  const msg = `COUNTERPART_NETWORK_BLOCKED: refused connection to ${host}`;
  if (process.env.CP_BLOCK_LOG) {
    try {
      fs.appendFileSync(process.env.CP_BLOCK_LOG, `${host}\n`);
    } catch {}
  }
  return new Error(msg);
}

// ---- stand-in services ----
const http = require("node:http");
const https = require("node:https");
let SERVICES = {};
try { SERVICES = JSON.parse(process.env.CP_SERVICES || "{}"); } catch {}
const DISCOVER = process.env.CP_DISCOVER_URL || "";
const standIn = (host) => {
  const h = String(host).toLowerCase();
  if (isAllowed(h)) return null;
  return SERVICES[h] || DISCOVER || null;
};
function reroute(orig) {
  return function (a, b, c) {
    let opts, cb;
    if (typeof a === "string" || a instanceof URL) {
      const u = new URL(String(a));
      opts = { hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, ...(b && typeof b === "object" ? b : {}) };
      cb = typeof b === "function" ? b : c;
    } else { opts = { ...a }; cb = b; }
    const host = String(opts.hostname || opts.host || "localhost").replace(/:\d+$/, "");
    const to = standIn(host);
    if (!to) return orig.apply(this, arguments);
    const [h, p] = to.split(":");
    opts.headers = { ...(opts.headers || {}), "x-cp-host": host };
    opts.hostname = h; opts.host = h; opts.port = Number(p); opts.protocol = "http:";
    opts.agent = false; delete opts.servername; // a fresh connection each time: a pooled one the stand-in closed while idle would fail the next call
    const req = http.request(opts, cb);
    // The caller thinks this is a secure connection and may wait for the secure-connect event before it sends anything (Stripe's SDK does).
    req.once("socket", (sock) => {
      const ready = () => sock.emit("secureConnect");
      if (sock.connecting) sock.once("connect", ready); else process.nextTick(ready);
    });
    return req;
  };
}
for (const mod of [http, https]) {
  mod.request = reroute(mod.request);
  mod.get = function () { const r = mod.request.apply(this, arguments); r.end(); return r; };
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.createConnection hands connect() a pre-normalized [options, cb] array.
  const a = Array.isArray(args[0]) ? args[0][0] : args[0];
  let host;
  let isPath = false;
  if (a && typeof a === "object" && !Array.isArray(a)) {
    if (a.path) isPath = true;
    host = a.host || a.hostname || "localhost";
  } else if (typeof a === "string" && Number.isNaN(Number(a))) {
    isPath = true;
  } else {
    host = typeof args[1] === "string" ? args[1] : "localhost";
  }
  if (!isPath && !isAllowed(host)) {
    const err = blocked(host);
    process.nextTick(() => this.destroy(err));
    return this;
  }
  return origConnect.apply(this, args);
};

if (typeof globalThis.fetch === "function") {
  const realFetch = globalThis.fetch;
  globalThis.fetch = function (input, init) {
    try {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (!isAllowed(url.hostname)) {
        const to = standIn(url.hostname);
        if (!to) return Promise.reject(blocked(url.hostname));
        const next = `http://${to}${url.pathname}${url.search}`;
        const headers = new Headers((input && input.headers) || (init && init.headers) || undefined);
        headers.set("x-cp-host", url.hostname);
        return realFetch.call(this, typeof input === "object" && !(input instanceof URL) ? new Request(next, input) : next, { ...(init || {}), headers });
      }
    } catch {}
    return realFetch.call(this, input, init);
  };
}
