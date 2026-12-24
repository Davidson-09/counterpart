import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "@playwright/test";
import { externalLinks, observeMain, textBlocks } from "../src/observer/presentation";

// The recorder keeps what a phone needs to draw a page the way the web does: where outside links go, the pictures, and line breaks.
const html = `<main>
  <h1>Welcome</h1>
  <a href="https://example.com/deploy"><button>Deploy your own</button></a>
  <a href="/pricing">Pricing</a>
  <a href="mailto:hi@example.com">Email us</a>
  <div id="term"><div>$ git clone x</div><div>$ pnpm install</div><div>$ pnpm dev</div></div>
  <p>One long paragraph that wraps naturally on a small screen but has no real line breaks in it at all.</p>
  <svg viewBox="0 0 24 24" width="30" height="20" style="color:rgb(255, 0, 0)"><path fill="currentColor" d="M0 0h24v24H0z"/></svg>
  <div id="badge" style="width:48px;height:48px;border-radius:6px;background:rgb(249, 115, 22);display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 24 24" width="24" height="24" style="color:white"><path fill="currentColor" d="M0 0h24v24H0z"/></svg></div>
  <svg aria-hidden="true" width="10" height="10"><path d="M0 0h1v1H0z"/></svg>
  <img alt="Logo" src="/logo.png" width="40" height="20">
  <img alt="" src="/spacer.png" width="1" height="1">
</main>`;

let server: http.Server, browser: Browser, page: Page, base = "";
beforeAll(async () => {
  server = http.createServer((_q, r) => r.setHeader("content-type", "text/html").end(html));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(base + "/");
}, 60_000);
afterAll(async () => { await browser?.close(); server?.close(); });

describe("outside links", () => {
  const yaml = `- main:
  - link "Deploy your own":
    - /url: https://example.com/deploy
    - button "Deploy your own"
  - link "Pricing":
    - /url: /pricing
  - link "Same site":
    - /url: http://127.0.0.1:9/inside
  - link "Email us":
    - /url: mailto:hi@example.com
  - link "Say \\"hi\\"":
    - /url: https://example.com/q`;
  it("keeps links that leave the app (web, mail, phone) and drops the ones inside it", () => {
    expect(externalLinks(yaml, "http://127.0.0.1:9/")).toEqual([
      { name: "Deploy your own", href: "https://example.com/deploy" },
      { name: "Email us", href: "mailto:hi@example.com" },
      { name: 'Say "hi"', href: "https://example.com/q" },
    ]);
  });
  it("finds none when there are none", () => expect(externalLinks("- main:\n  - heading \"x\" [level=1]", "http://a/")).toEqual([]));
});

describe("blocks of text that have line breaks", () => {
  it("only keeps blocks whose flattened text is the name of a text item on the screen", () => {
    const blocks = [{ flat: "$ a $ b", lines: ["$ a", "$ b"] }, { flat: "other", lines: ["o", "ther"] }];
    const tree = [{ role: "text", name: "$ a $ b" }, { role: "heading", name: "other" }];
    expect(textBlocks(tree, blocks)).toEqual([{ text: "$ a $ b", lines: ["$ a", "$ b"] }]);
  });
});

describe("reading a real page", () => {
  it("returns the usual tree, untouched, plus the presentation details", async () => {
    const seen = await observeMain(page, undefined, base + "/");
    const roles = seen.semantic.map((n) => n.role);
    expect(roles).toContain("heading");
    expect(JSON.stringify(seen.semantic)).not.toMatch(/href|svg|lines/); // the compared tree stays plain
    expect(seen.presentation.links).toEqual([
      { name: "Deploy your own", href: "https://example.com/deploy" },
      { name: "Email us", href: "mailto:hi@example.com" },
    ]);
  });
  it("keeps the line breaks of the terminal block and not of a wrapped paragraph", async () => {
    const { presentation } = await observeMain(page, undefined, base + "/");
    expect(presentation.lines).toEqual([{ text: "$ git clone x $ pnpm install $ pnpm dev", lines: ["$ git clone x", "$ pnpm install", "$ pnpm dev"] }]);
  });
  it("draws pictures in the order they appear: the svg (with its colour and size) then the image (with a full address)", async () => {
    const { presentation, semantic } = await observeMain(page, undefined, base + "/");
    const imgs = JSON.stringify(semantic).match(/"role":"img"/g) ?? [];
    expect(imgs.length).toBe(3); // the hidden svg and the empty-alt image are not pictures to the page
    expect(presentation.media).toHaveLength(3);
    expect(presentation.media![0]).toMatchObject({ width: 30, height: 20 });
    expect(presentation.media![0]!.svg).toContain("rgb(255, 0, 0)"); // currentColor is made real
    expect(presentation.media![0]!.svg).not.toContain("currentColor");
    expect(presentation.media![0]!.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(presentation.media![2]).toMatchObject({ src: base + "/logo.png", alt: "Logo", width: 40, height: 20 });
  });
  it("keeps the coloured square a small icon sits in, so a white icon is not drawn on white", async () => {
    const { presentation } = await observeMain(page, undefined, base + "/");
    expect(presentation.media![1]!.box).toEqual({ width: 48, height: 48, background: "rgb(249, 115, 22)", radius: 6 });
    expect(presentation.media![0]!.box).toBeUndefined(); // nothing coloured around the first one
    expect(presentation.media![2]!.box).toBeUndefined();
  });
  it("does not guess when the pictures it found and the pictures the page lists do not line up", async () => {
    await page.evaluate(() => { document.querySelector("main")!.insertAdjacentHTML("beforeend", '<div role="img" aria-label="chart"></div>'); });
    const { presentation, semantic } = await observeMain(page, undefined, base + "/");
    expect(JSON.stringify(semantic).match(/"role":"img"/g)!.length).toBe(4);
    expect(presentation.media).toHaveLength(4); // a role=img box with nothing to copy is still a slot, so the order holds
    expect(presentation.media![3]).toMatchObject({ alt: "chart" });
    expect(presentation.media![3]!.svg).toBeUndefined();
    expect(presentation.media![3]!.src).toBeUndefined();
  });
});

describe("colours the phone can read", () => {
  it("turns modern colour notation (lab, oklch) into plain rgb for the badge and for the svg's own colours", async () => {
    const p2 = await browser.newPage();
    await p2.setContent(`<main><h1>Hi</h1><div style="width:48px;height:48px;background:lab(64.272 57.1788 90.3583)"><svg viewBox="0 0 24 24" width="24" height="24" style="color:oklch(0.7 0.15 150)"><path fill="currentColor" style="stroke:lab(50 40 30)" d="M0 0h24v24H0z"/></svg></div></main>`);
    const { presentation } = await observeMain(p2, undefined, "http://x/");
    const m = presentation.media![0]!;
    expect(m.box!.background).toMatch(/^rgba?\(\d+, \d+, \d+/);
    expect(m.svg).not.toMatch(/lab\(|oklch\(|currentColor/);
    expect(m.svg).toMatch(/fill="rgb\(/);
    expect(m.svg).toMatch(/stroke="rgb\(/);
    await p2.close();
  });
});

describe("recording a journey keeps the presentation details beside the approved parts", () => {
  it("adds one entry per step and leaves when/then exactly as they would have been", async () => {
    const { recordJourney } = await import("../src/observer/record");
    const target = {
      url: base,
      fixtures: { tables: {} },
      openAs: async () => ({ page: await browser.newPage(), close: async () => undefined }),
      reset: () => undefined,
      drainWrites: async () => [],
    };
    const spec = await recordJourney(target as never, { id: "home.open.1", as: "ada", steps: [{ do: { kind: "open", route: "/" }, until: { role: "heading", name: "Welcome" } }] } as never);
    expect(spec.presentation).toHaveLength(1);
    expect(spec.presentation![0]!.links).toEqual([{ name: "Deploy your own", href: "https://example.com/deploy" }, { name: "Email us", href: "mailto:hi@example.com" }]);
    expect(JSON.stringify(spec.then)).not.toMatch(/example\.com|svg|"lines"/); // what a person approves is unchanged
    const { specSchema } = await import("../src/spec");
    expect(specSchema.parse(JSON.parse(JSON.stringify(spec))).presentation).toHaveLength(1); // and it survives being saved and loaded
  });
});
