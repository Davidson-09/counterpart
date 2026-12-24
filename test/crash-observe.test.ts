import { describe, it, expect } from "vitest";
import { observeOnMobile, type Rig } from "../src/mobile/observe";
import { ScreenCrash } from "../src/mobile/crash";
import type { Spec } from "../src/spec";
import type { ContractStub } from "../src/stub/contract-stub";

const stub = { url: "http://x", writes: [], unhandled: [], reset() {}, async stop() {} } as unknown as ContractStub;
const spec = {
  version: 1, id: "s", given: { fixture: "f", now: "2026-06-15T10:00:00Z", as: "tok" },
  when: [{ do: { kind: "open", route: "/a" } }, { do: { kind: "tap", role: "button", name: "Go" } }],
  then: { version: 1, id: "s", steps: [] }, dynamic: [],
} as unknown as Spec;
const rigThatThrows = (message: string): Rig => ({
  createApi: () => ({}),
  createApp: () => ({ route: "/a", snapshot: () => [], open: async () => {} }),
  perform: async (_app, a) => { if (a.kind === "tap") throw new Error(message); },
  routes: [],
});

describe("observing a screen that throws", () => {
  it("reports a crash inside the screen's own code, with the step and the message", async () => {
    await expect(observeOnMobile(rigThatThrows("Cannot read properties of null (reading 'rows')"), spec, stub)).rejects.toMatchObject({
      name: "ScreenCrash", step: 1, action: "tap button 'Go'", message: "Cannot read properties of null (reading 'rows')",
    });
    await expect(observeOnMobile(rigThatThrows("x"), spec, stub)).rejects.toBeInstanceOf(ScreenCrash);
  });
  it("still treats a missing screen or element as an ordinary red spec, not a crash", async () => {
    const t = await observeOnMobile(rigThatThrows("nothing tappable: button 'Go'"), spec, stub);
    expect(t.steps).toHaveLength(2);
  });
});
