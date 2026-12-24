import { describe, it, expect } from "vitest";
import { memoryStore } from "../src/store/store";
import { openBoard } from "../src/fleet/board";
import { readCostsFrom } from "../src/cost/ledger";
import { getAdapter } from "../src/harness/harness";
import { workOnce } from "../src/harness/worker";
import { fakeRunner } from "../src/sandbox/runner";
import { isTransientFailure, pauseSeconds, waitForConnection, MAX_PAUSES } from "../src/harness/transient";

/** What Claude Code prints at the very end of a run (--output-format json). */
const result = (o: { is_error: boolean; result: string; api_error_status?: number | null }) =>
  JSON.stringify({ type: "result", subtype: o.is_error ? "error_during_execution" : "success", is_error: o.is_error, api_error_status: o.api_error_status ?? null, result: o.result, num_turns: 3, total_cost_usd: 0.2, usage: { input_tokens: 10, output_tokens: 5 } });

describe("telling a dropped connection from a bad result", () => {
  it("a connection that dropped, timed out or could not be found is a pause, not a failure", () => {
    for (const text of ["API Error: Unable to connect to API (ECONNRESET)", "API Error: Unable to connect to API (ETIMEDOUT)", "API Error: Unable to connect to API (ENOTFOUND)", "API Error: Connection error."])
      expect(isTransientFailure(result({ is_error: true, result: text }), 1), text).toBe(true);
  });
  it("a busy or overloaded service (529, 503, 502, 504, 500) and a rate limit (429) are pauses too", () => {
    for (const s of [529, 503, 502, 504, 500, 429]) expect(isTransientFailure(result({ is_error: true, api_error_status: s, result: "API Error" }), 1), String(s)).toBe(true);
  });
  it("a tool that died with only a network message and no result line is a pause", () => {
    expect(isTransientFailure("TypeError: fetch failed\n  cause: Error: getaddrinfo ENOTFOUND api.anthropic.com", 1)).toBe(true);
    expect(isTransientFailure("Error: socket hang up", 1)).toBe(true);
  });
  it("things only a person can fix are NOT pauses: a bad key, no credit, a refused request", () => {
    expect(isTransientFailure(result({ is_error: true, api_error_status: 401, result: "Invalid API key" }), 1)).toBe(false);
    expect(isTransientFailure(result({ is_error: true, api_error_status: 400, result: "Credit balance is too low" }), 1)).toBe(false);
    expect(isTransientFailure(result({ is_error: true, api_error_status: 403, result: "forbidden" }), 1)).toBe(false);
  });
  it("an ordinary failed run, or a good run that merely talks about a network error, is not a pause", () => {
    expect(isTransientFailure("3 tests failed", 1)).toBe(false);
    expect(isTransientFailure("", 1)).toBe(false);
    expect(isTransientFailure(result({ is_error: false, result: "Added a retry for ECONNRESET in the fetch helper" }), 0)).toBe(false);
  });
});

describe("how long to wait", () => {
  it("waits longer each time in a row, up to five minutes, and gives up after a while", () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(pauseSeconds)).toEqual([15, 30, 60, 120, 300, 300, 300]);
    expect(MAX_PAUSES).toBe(20);
  });
});

describe("waiting for the connection to come back", () => {
  it("waits the whole time in one-second steps and says so", async () => {
    const slept: number[] = [];
    expect(await waitForConnection(1, async (ms) => { slept.push(ms); }, () => false)).toBe("waited");
    expect(slept).toHaveLength(15); expect(new Set(slept)).toEqual(new Set([1000]));
  });
  it("stops waiting at once when someone presses Stop", async () => {
    let n = 0; const slept: number[] = [];
    expect(await waitForConnection(5, async (ms) => { slept.push(ms); n++; }, () => n >= 3)).toBe("stopped");
    expect(slept).toHaveLength(3);
  });
});

describe("worker: a dropped connection is given back, not counted as a failure", () => {
  const setup = async (stdout: string, exit: number) => {
    const store = memoryStore().tenant("acme");
    const board = await openBoard({ tenant: "acme" });
    await board.enqueue({ id: "t1", title: "T", paths: ["app/a.ts"], brief: "b" });
    const runner = fakeRunner(() => ({ exitCode: exit, changedFiles: ["app/a.ts"], blockedHosts: [], stdout }));
    let gatesRan = 0;
    const run = () => workOnce({ board, tenant: store, runner, adapter: getAdapter("claude-code"), worker: "w1", slice: "s", target: "typescript", gates: async () => { gatesRan++; return { green: 1, total: 1 }; }, now: () => new Date("2026-12-22T10:00:00Z"), image: "x", workdir: "/tmp/wt", allowedHosts: ["example.com"], proxyUrl: "http://p", untrusted: [] });
    return { board, store, run, gates: () => gatesRan };
  };
  it("returns 'paused' with the reason, does not run the checks, releases the task so the next turn takes it again, and notes it in the cost log", async () => {
    const { board, store, run, gates } = await setup(result({ is_error: true, result: "API Error: Unable to connect to API (ECONNRESET)" }), 1);
    const r = await run();
    expect(r).toMatchObject({ taskId: "t1", result: "paused" });
    expect(r!.message).toMatch(/connection|network/i);
    expect(gates()).toBe(0);
    expect((await board.status(new Date("2026-12-22T10:00:00Z")))[0]!.state).not.toBe("done");
    expect((await readCostsFrom(store))[0]!.notes).toMatch(/connection|network/i);
    expect((await run())!.taskId).toBe("t1");
  });
  it("a real rejection still counts as a failure", async () => {
    const { run } = await setup("3 tests failed", 1);
    expect((await run())!.result).toBe("rejected");
  });
});
