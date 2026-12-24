import { describe, it, expect } from "vitest";

// Loaded by path: the template only type-checks once scaffolded, next to its generated client.
const HARNESS = "../templates/rn-rig/src/harness";
type UiNode = { role: string; onFill?: (value: string) => void };

describe("headless harness", () => {
  it('reaches a field with no accessible name as name "", the way a journey records it', async () => {
    const typed: string[] = [];
    const view: UiNode[] = [{ role: "textbox", onFill: (v) => void typed.push(`first:${v}`) }, { role: "textbox", onFill: (v) => void typed.push(`second:${v}`) }];
    const app = { view: () => view, idle: async () => {} } as any;
    const { perform } = await import(/* @vite-ignore */ HARNESS);
    await perform(app, { kind: "fill", role: "textbox", name: "", value: "x", nth: 1 });
    expect(typed).toEqual(["second:x"]);
  });

  it("taps the nth of several rows that share a name, counting every match as the web does", async () => {
    const tapped: string[] = [];
    const row = (id: string) => ({ role: "row", name: "View leave request from Jane Doe", onTap: () => void tapped.push(id) });
    const view: UiNode[] = [row("a"), row("b"), row("c")] as any;
    const app = { view: () => view, idle: async () => {} } as any;
    const { perform } = await import(/* @vite-ignore */ HARNESS);
    await perform(app, { kind: "tap", role: "row", name: "View leave request from Jane Doe", nth: 2 });
    await perform(app, { kind: "tap", role: "row", name: "View leave request from Jane Doe" });
    expect(tapped).toEqual(["c", "a"]);
  });

  it("says so when there is no nth match to tap", async () => {
    const app = { view: () => [{ role: "row", name: "r", onTap: () => {} }], idle: async () => {} } as any;
    const { perform } = await import(/* @vite-ignore */ HARNESS);
    await expect(perform(app, { kind: "tap", role: "row", name: "r", nth: 3 })).rejects.toThrow(/nothing tappable/);
  });
});
