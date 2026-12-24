import path from "node:path";
import { pathToFileURL } from "node:url";
import { describeAction, type Spec } from "../spec";
import type { Step, Trace } from "../trace";
import { FIXED_LOCATION, FIXED_TIME_ZONE } from "../web/harness";
import type { ContractStub } from "../stub/contract-stub";
import { isHarnessMiss, ScreenCrash } from "./crash";

export type Rig = {
  createApi: (o: { baseUrl: string; token: string }) => any;
  createApp: (o: { api: any; routes: any[]; now: () => Date; location?: () => Promise<{ latitude: number; longitude: number } | null>; copy?: (text: string) => Promise<void>; timeZone?: string }) => { route: string; snapshot(): any[]; open(r: string): Promise<void> };
  perform: (app: any, action: any) => Promise<void>;
  routes: any[];
};

/** Load a scaffolded rig from disk. */
export async function loadRig(dir: string): Promise<Rig> {
  const load = (f: string) => import(/* @vite-ignore */ pathToFileURL(path.resolve(dir, "src", f)).href);
  const [api, app, harness, screens] = await Promise.all([load("api.ts"), load("app.ts"), load("harness.ts"), load("screens/index.ts")]);
  return { createApi: api.createApi, createApp: app.createApp, perform: harness.perform, routes: screens.routes };
}

/** Run a spec's actions on the headless mobile app and observe each step, in the same Trace format as the web. */
export async function observeOnMobile(rig: Rig, spec: Spec, stub: ContractStub): Promise<Trace> {
  const api = rig.createApi({ baseUrl: stub.url + "/mobile/v1", token: spec.given.as });
  const now = new Date(spec.given.now);
  let copiedNow: string[] = [];
  const app = rig.createApp({ api, routes: rig.routes, now: () => now, location: async () => FIXED_LOCATION, copy: async (text) => void copiedNow.push(text), timeZone: FIXED_TIME_ZONE });
  let written = stub.writes.length;
  const steps: Step[] = [];
  for (const [i, s] of spec.when.entries()) {
    const before = app.route;
    // A screen that doesn't exist yet can't perform the action. Record what is on screen and carry on: the differ reports it as red.
    // Anything else thrown is the screen's own code failing: a crash.
    await rig.perform(app, s.do).catch((e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      if (!isHarnessMiss(message)) throw new ScreenCrash(i, describeAction(s.do), message);
    });
    const after = app.route;
    const navigation = s.do.kind === "open" ? (after === s.do.route ? "stay" : after) : after === before ? "stay" : after;
    const writes = stub.writes.slice(written);
    written = stub.writes.length;
    const copied = copiedNow;
    copiedNow = [];
    steps.push({ action: describeAction(s.do), navigation, requests: writes.map((w) => ({ op: w.op, body: w.body })), semantic: app.snapshot(), ...(copied.length ? { copied } : {}) });
  }
  return { version: 1, id: spec.id, steps };
}
