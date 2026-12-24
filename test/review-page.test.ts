import { describe, it, expect } from "vitest";
import { renderReviewPage } from "../src/derivation/review-page";
import type { ProposedSpec } from "../src/derivation/approve";

const spec = (o: Partial<ProposedSpec> & { id: string }): ProposedSpec => ({ approved: false, as: "ada", opens: "/x", steps: 1, shows: ["Hello"], outline: [{ action: "open /x", requests: 0, shows: ["Hello"] }], ...o });
const groups = [
  { slice: "dashboard", specs: [spec({ id: "dash.open.1", opens: "/dashboard" }), spec({ id: "dash.err.1", looksBroken: true }), spec({ id: "dash.done.1", approved: true, approvedBy: "Ada Lovelace", approvedAt: "2026-12-23T10:00:00.000Z" })] },
  { slice: "pricing", specs: [spec({ id: "pricing.open.1", standIns: ["stripe"], outline: [{ action: "open /pricing", requests: 2, shows: ["Base", "$8 per user / month"] }, { action: "tap button 'Pay'", goesTo: "/checkout", requests: 1, shows: ["Checkout"] }] })] },
];
const html = renderReviewPage(groups, { appName: "saas-starter", home: "/tmp/h" });

describe("the review page", () => {
  it("is a decision page for Lavish: annotations off, one tracked question, answers queued once", () => {
    expect(html).toMatch(/<html[^>]*data-lavish-annotate="off"/);
    expect(html).toContain('data-lavish-question="spec-decisions"');
    expect(html).toContain("window.lavish");
    expect(html).toContain("queuePrompt");
    expect(html.match(/queuePrompt\(/g)!.length).toBe(1);
  });
  it("shows every spec with a build / skip / change choice and a comment box, grouped by slice", () => {
    for (const id of ["dash.open.1", "dash.err.1", "pricing.open.1"]) {
      expect(html).toContain(`name="d:${id === "pricing.open.1" ? "pricing" : "dashboard"}/${id}"`);
      expect(html).toContain(`data-spec="${id === "pricing.open.1" ? "pricing" : "dashboard"}/${id}"`);
    }
    expect(html.match(/type="radio"[^>]*value="build"/g)!.length).toBe(3);
    expect(html.match(/type="radio"[^>]*value="skip"/g)!.length).toBe(3);
    expect(html.match(/type="radio"[^>]*value="change"/g)!.length).toBe(3);
    expect(html.match(/<textarea/g)!.length).toBe(3 + 1);
    expect(html).toContain("dashboard");
    expect(html).toContain("pricing");
  });
  it("tells the steps in plain words, including where a tap leads and what the screen shows", () => {
    expect(html).toContain("tap button &#39;Pay&#39;");
    expect(html).toContain("/checkout");
    expect(html).toContain("$8 per user / month");
  });
  it("starts every spec undecided, so nothing is built by pressing Queue without reading", () => {
    expect(html).not.toMatch(/name="d:dashboard\/dash\.open\.1" value="build" checked/);
    expect(html).not.toMatch(/name="d:pricing\/pricing\.open\.1" value="(build|skip|change)" checked/);
  });
  it("warns about error pages and made-up outside data, and starts error pages on skip", () => {
    expect(html).toMatch(/looks like an error page/i);
    expect(html).toMatch(/made-up data from stripe/i);
    expect(html).toMatch(/name="d:dashboard\/dash\.err\.1" value="skip" checked/);
  });
  it("shows an approved spec as settled, with who approved it, and no controls for it", () => {
    expect(html).toContain("Approved by Ada Lovelace");
    expect(html).not.toContain('name="d:dashboard/dash.done.1"');
  });
  it("starts from an earlier decision when there is one", () => {
    const h = renderReviewPage([{ slice: "s", specs: [spec({ id: "a", decision: "change", comment: "check the empty state" })] }], { appName: "x", home: "/h" });
    expect(h).toMatch(/name="d:s\/a" value="change" checked/);
    expect(h).toContain("check the empty state");
  });
  it("cannot be broken or hijacked by text from the app", () => {
    const evil = renderReviewPage([{ slice: "s", specs: [spec({ id: "a", outline: [{ action: "open </textarea><img src=x onerror=alert(2)>", requests: 0, shows: ['<script>alert(1)</script>', '"><b>x</b>'] }], comment: "</textarea><script>alert(3)</script>" })] }], { appName: "<i>app</i>", home: "/h" });
    expect(evil).not.toContain("<script>alert");
    expect(evil).not.toContain("<img src=x");
    expect(evil).not.toContain("<i>app</i>");
    expect(evil).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
  it("works when nothing waits", () => {
    const h = renderReviewPage([{ slice: "s", specs: [spec({ id: "a", approved: true, approvedBy: "Ada Lovelace" })] }], { appName: "x", home: "/h" });
    expect(h).toMatch(/nothing is waiting/i);
  });
  it("asks for the approver's name and can copy the answers when Lavish is not there", () => {
    expect(html).toContain('id="by"');
    expect(html).toMatch(/copy .*decisions/i);
  });
});

describe("the review page's script", () => {
  it("selects Change by itself when a note is typed on a spec with no choice yet", () => {
    expect(html).toMatch(/addEventListener\('input'[\s\S]*value="change"[\s\S]*tally\(\)/);
  });
  it("has no template-literal syntax that would break inside the page string", () => {
    const script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
    expect(script).not.toContain("`");
    expect(script).not.toContain("${");
  });
});

describe("a spec that changed after it was approved", () => {
  it("shows as waiting with a plain note saying who approved the older version", () => {
    const html = renderReviewPage([{ slice: "s", specs: [{ id: "a", approved: false, changedSince: { by: "Ada <b>L</b>", at: "2026-12-23T00:00:00.000Z" } }] }], { appName: "x", home: "/h" });
    expect(html).toContain("changed since Ada &lt;b&gt;L&lt;/b&gt; approved it");
    expect(html).not.toContain("<b>L</b>");
  });
});
