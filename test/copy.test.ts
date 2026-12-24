import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "@playwright/test";
import { installClipboardRecorder, takeCopied } from "../src/observer/clipboard";
import { observeWithPresentation, type ObserveTarget } from "../src/observer/record";
import { exploreAppDetailed } from "../src/discover/explore";
import { observeOnMobile, type Rig } from "../src/mobile/observe";
import { stepSchema, type Trace } from "../src/trace";
import type { Spec } from "../src/spec";
import type { ContractStub } from "../src/stub/contract-stub";

// A screen can put text on the clipboard. On the web that is `navigator.clipboard.writeText`; the factory records it per step,
// the phone does it through `ctx.copy`, and the two must agree.
const html = `<main>
  <h1>Terminal</h1>
  <button aria-label="Copy to clipboard" onclick="navigator.clipboard.writeText('git clone x\\npnpm install')">Copy</button>
  <textarea id="t">from the box</textarea>
  <button onclick="document.getElementById('t').select();document.execCommand('copy')">Copy the box</button>
  <button onclick="document.body.dataset.x='1'">Do nothing visible</button>
</main>`;

let server: http.Server, browser: Browser, base = "";
beforeAll(async () => {
  server = http.createServer((_q, r) => r.setHeader("content-type", "text/html").end(html));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => { await browser?.close(); server?.close(); });

const fresh = async (): Promise<Page> => {
  const page = await (await browser.newContext()).newPage();
  await installClipboardRecorder(page);
  await page.goto(base + "/");
  return page;
};

describe("recording what the web copies", () => {
  it("catches text written with the clipboard api, and starts empty again after it is read", async () => {
    const page = await fresh();
    expect(await takeCopied(page)).toEqual([]);
    await page.getByRole("button", { name: "Copy to clipboard" }).click();
    expect(await takeCopied(page)).toEqual(["git clone x\npnpm install"]);
    expect(await takeCopied(page)).toEqual([]);
  });
  it("catches the old select-and-copy command too", async () => {
    const page = await fresh();
    await page.getByRole("button", { name: "Copy the box" }).click();
    expect(await takeCopied(page)).toEqual(["from the box"]);
  });
  it("keeps recording after the page opens another address", async () => {
    const page = await fresh();
    await page.goto(base + "/again");
    await page.getByRole("button", { name: "Copy to clipboard" }).click();
    expect(await takeCopied(page)).toEqual(["git clone x\npnpm install"]);
  });
  it("lets the page carry on as if the copy worked, so a 'Copied!' state still shows", async () => {
    const page = await fresh();
    const ok = await page.evaluate(() => navigator.clipboard.writeText("x").then(() => "ok", () => "refused"));
    expect(ok).toBe("ok");
  });
});

const target = (): ObserveTarget => ({
  url: base, fixtures: {}, openAs: async (_as) => { const ctx = await browser.newContext(); const page = await ctx.newPage(); return { page, close: () => ctx.close() }; },
  reset() {}, drainWrites: async () => [],
});

describe("a journey records the copy on its step", () => {
  it("puts the copied text on the step that did it, and nothing on the others", async () => {
    const { trace } = await observeWithPresentation(target(), "tok", [{ do: { kind: "open", route: "/" } }, { do: { kind: "tap", role: "button", name: "Copy to clipboard" } }], "j");
    expect(trace.steps[0]!.copied).toBeUndefined();
    expect(trace.steps[1]!.copied).toEqual(["git clone x\npnpm install"]);
    expect(() => stepSchema.parse(trace.steps[1])).not.toThrow();
  });
});

describe("the explorer keeps a tap that only copies", () => {
  it("proposes it although the page looks the same afterwards, and leaves out taps that do nothing", async () => {
    const r = await exploreAppDetailed(target(), { as: "tok", start: ["/"], maxJourneys: 10, maxRoutes: 1 });
    const taps = r.proposals.flatMap((p) => p.journey.steps.map((s) => s.do)).filter((a) => a.kind === "tap").map((a: any) => a.name);
    expect(taps).toContain("Copy to clipboard");
    expect(taps).toContain("Copy the box");
    expect(taps).not.toContain("Do nothing visible");
  }, 120_000);
});

describe("the phone side records what it copies", () => {
  const stub = { url: "http://x", writes: [], unhandled: [], reset() {}, async stop() {} } as unknown as ContractStub;
  const spec = { version: 1, id: "s", given: { fixture: "f", now: "2026-06-15T10:00:00Z", as: "tok" },
    when: [{ do: { kind: "open", route: "/" } }, { do: { kind: "tap", role: "button", name: "Copy to clipboard" } }],
    then: { version: 1, id: "s", steps: [] }, dynamic: [] } as unknown as Spec;
  const rig = (): Rig => ({
    createApi: () => ({}),
    createApp: ((o: any) => ({ route: "/", snapshot: () => [], open: async () => {}, copy: o.copy })) as any,
    perform: async (app: any, a: any) => { if (a.kind === "tap") await app.copy("git clone x\npnpm install"); },
    routes: [],
  });
  it("hands the screens a copy that is written down per step", async () => {
    const t: Trace = await observeOnMobile(rig(), spec, stub);
    expect(t.steps[0]!.copied).toBeUndefined();
    expect(t.steps[1]!.copied).toEqual(["git clone x\npnpm install"]);
  });
});

// Loaded by path: the template only type-checks once scaffolded, next to its generated client.
const APP = "../templates/rn-rig/src/app";
describe("the rig gives screens ctx.copy", () => {
  it("passes the app's copy to a screen, and does nothing when the app gives none", async () => {
    const { createApp } = await import(/* @vite-ignore */ APP);
    const seen: string[] = [];
    const routes = [{ pattern: "/", create: (ctx: any) => ({ view: () => [{ role: "button", name: "Copy", onTap: () => ctx.copy("hello") }] }) }];
    const withCopy = createApp({ api: {} as any, routes, now: () => new Date(0), copy: async (t: string) => void seen.push(t) });
    await withCopy.open("/");
    await withCopy.view()[0]!.onTap!();
    expect(seen).toEqual(["hello"]);
    const without = createApp({ api: {} as any, routes, now: () => new Date(0) });
    await without.open("/");
    await expect(Promise.resolve(without.view()[0]!.onTap!())).resolves.toBeUndefined();
  });
});
