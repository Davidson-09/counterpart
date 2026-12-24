import { describe, it, expect } from "vitest";
import { buildHints, hintsSource } from "../src/assemble/hints";

const step = (navigation: string, semantic: unknown[] = []) => ({ action: "x", navigation, requests: [], semantic });
const spec = (when: unknown[], steps: unknown[], presentation?: unknown[]) => ({ when, then: { version: 1, id: "s", steps }, ...(presentation ? { presentation } : {}) }) as never;

describe("hints for the phone app, built from the approved specs", () => {
  it("collects outside links by name, line breaks by text, and pictures by screen", () => {
    const h = buildHints([
      spec([{ do: { kind: "open", route: "/" } }], [step("stay", [{ role: "img" }])], [{
        links: [{ name: "Deploy your own", href: "https://vercel.com/x" }],
        lines: [{ text: "$ a $ b", lines: ["$ a", "$ b"] }],
        media: [{ svg: "<svg/>", width: 24, height: 24 }],
      }]),
    ]);
    expect(h.links).toEqual({ "Deploy your own": "https://vercel.com/x" });
    expect(h.lines).toEqual({ "$ a $ b": ["$ a", "$ b"] });
    expect(h.media).toEqual({ "/": [{ svg: "<svg/>", width: 24, height: 24 }] });
  });

  it("puts pictures under the screen the step ended on: open, then a click that goes somewhere", () => {
    const h = buildHints([
      spec([{ do: { kind: "open", route: "/dashboard" } }, { do: { kind: "click", role: "link", name: "Pricing" } }],
        [step("stay"), step("/pricing", [{ role: "img" }])],
        [{}, { media: [{ src: "https://x/y.png", alt: "Plan" }] }]),
    ]);
    expect(Object.keys(h.media)).toEqual(["/pricing"]);
  });

  it("keeps the first of two things with the same name, and skips specs recorded before this existed", () => {
    const h = buildHints([
      spec([{ do: { kind: "open", route: "/" } }], [step("stay")], [{ links: [{ name: "Docs", href: "https://a.example/" }] }]),
      spec([{ do: { kind: "open", route: "/" } }], [step("stay")], [{ links: [{ name: "Docs", href: "https://b.example/" }] }]),
      spec([{ do: { kind: "open", route: "/x" } }], [step("stay")]),
    ]);
    expect(h.links).toEqual({ Docs: "https://a.example/" });
  });

  it("never lets an address be anything but a plain web, mail or phone link", () => {
    const h = buildHints([spec([{ do: { kind: "open", route: "/" } }], [step("stay")], [{ links: [{ name: "Bad", href: "javascript:alert(1)" }, { name: "Ok", href: "tel:+234" }] }])]);
    expect(h.links).toEqual({ Ok: "tel:+234" });
  });

  it("writes a source file the app can import, which parses back to the same hints", () => {
    const h = buildHints([spec([{ do: { kind: "open", route: "/" } }], [step("stay")], [{ links: [{ name: 'Say "hi"', href: "https://e.example/a?b=1&c=2" }] }])]);
    const src = hintsSource(h);
    expect(src).toContain("export const hints");
    const json = src.slice(src.indexOf("= ") + 2, src.lastIndexOf(";"));
    expect(JSON.parse(json)).toEqual(h);
  });
});
