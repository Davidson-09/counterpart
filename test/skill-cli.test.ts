import { describe, it, expect } from "vitest";
import { projectIdOf, defaultHome, nextStep } from "../src/cli/skill";
import type { DeriveState } from "../src/derivation/derive";

const st = (steps: [string, string, string?][], over: Partial<DeriveState> = {}): DeriveState => ({
  status: "done", web: "/w/shop", startedAt: "t", steps: steps.map(([id, state, detail]) => ({ id: id as never, label: id, state: state as never, detail: detail ?? "" })), log: [], slices: [], dropped: [], ...over,
});
const where = { web: "/w/shop", home: "/w/shop/.counterpart" };

describe("skill command line helpers", () => {
  it("names a project from its folder, safe for file names", () => {
    expect(projectIdOf("/Users/a/My Shop App")).toBe("my-shop-app");
    expect(projectIdOf("/x/nextjs-saas-starter/")).toBe("nextjs-saas-starter");
  });
  it("keeps what it makes inside the app's own repo, in .counterpart", () => { expect(defaultHome("/w/shop")).toBe("/w/shop/.counterpart"); });
});

describe("what to do next, in words an AI tool can follow", () => {
  it("no manifest: write one, check it, run again", () => {
    const t = nextStep(st([["slices", "done"], ["plan", "done"], ["explore", "skipped", "Specs come from watching the app run, and the app has no manifest yet."], ["record", "skipped"]]), where);
    expect(t).toMatch(/manifest-brief\.ts/); expect(t).toMatch(/check-manifest\.ts/); expect(t).toMatch(/derive\.ts/);
  });
  it("a manifest cannot describe the app: says so and that no specs can be recorded", () => {
    const t = nextStep(st([["slices", "done"], ["plan", "done"], ["manifest", "skipped", "This app talks to Supabase."], ["explore", "skipped", "x"], ["record", "skipped"]]), where);
    expect(t).toMatch(/Supabase/); expect(t).not.toMatch(/write a manifest/i);
  });
  it("packages missing: ask the person, then install, then run again", () => {
    const t = nextStep(st([["slices", "done"], ["plan", "done"], ["explore", "failed", "The app's packages are not installed in /w/shop. Run the install command"], ["record", "waiting"]], { status: "failed" }), where);
    expect(t).toMatch(/ask the user/i); expect(t).toMatch(/install/); expect(t).toMatch(/derive\.ts/);
  });
  it("recorded: review in the conversation, never approve without the user's name and say-so", () => {
    const t = nextStep(st([["slices", "done"], ["plan", "done"], ["explore", "done"], ["record", "done", "8 specs kept as proposals, 5 dropped."]]), where);
    expect(t).toMatch(/review\.ts/); expect(t).toMatch(/name/i); expect(t).toMatch(/approve-slice\.ts/);
  });
  it("any other failure shows the step and its reason", () => {
    const t = nextStep(st([["slices", "failed", "no screens found under app/"], ["plan", "waiting"]], { status: "failed" }), where);
    expect(t).toMatch(/slices/); expect(t).toMatch(/no screens found/);
  });
});
