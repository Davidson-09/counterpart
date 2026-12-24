import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "@playwright/test";
import { perform, settle, snapshotMain } from "../src/observer/record";

// A page that shows an empty state, with no "Loading" text, while its data is still on the way.
const page = `<main><h1>Leave</h1><p id="n">0 total</p><button onclick="load()">Again</button></main>
<script>
  const load = () => fetch("/data").then((r) => r.text()).then((t) => { document.getElementById("n").textContent = t; });
  load();
</script>`;

let server: http.Server;
let browser: Browser;
let url = "";
let served = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    // A dev server compiling a route on its first visit.
    if (req.url === "/slow") return void setTimeout(() => res.setHeader("content-type", "text/html").end("<main>compiled</main>"), 33_000);
    if (req.url === "/data") return void setTimeout(() => res.end(`${++served} total`), 2500);
    res.setHeader("content-type", "text/html");
    res.end(page);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  server?.close();
});

describe("settle", () => {
  it("waits for requests still in flight, after a page load and after a tap", async () => {
    const p = await browser.newPage();
    await perform(p, url, { kind: "open", route: "/" });
    await settle(p);
    expect(await snapshotMain(p)).toContain("1 total");
    await perform(p, url, { kind: "tap", role: "button", name: "Again" });
    await settle(p);
    expect(await snapshotMain(p)).toContain("2 total");
  }, 60_000);

  it("waits out an empty region and a Loading message even when nothing is in flight, as between retries", async () => {
    const p = await browser.newPage();
    await p.setContent(`<main></main><script>
      const m = document.querySelector("main");
      setTimeout(() => (m.innerHTML = "<p>Loading appraisal...</p>"), 1500);
      setTimeout(() => (m.innerHTML = "<p>Not found</p>"), 4000);
    </script>`);
    await settle(p);
    expect(await snapshotMain(p)).toContain("Not found");
  }, 60_000);

  it("waits for a page that is slow to arrive the first time", async () => {
    const p = await browser.newPage();
    await perform(p, url, { kind: "open", route: "/slow" });
    expect(await snapshotMain(p)).toContain("compiled");
  }, 60_000);
});
