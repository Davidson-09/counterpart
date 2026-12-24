import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { openBoard, type Board } from "../src/fleet/board";
import { startBoardServer, type BoardServer } from "../src/fleet/server";
import { boardClient, type BoardClient } from "../src/fleet/client";

let board: Board;
let server: BoardServer;
let a: BoardClient;
let b: BoardClient;
beforeEach(async () => {
  board = await openBoard();
  await board.enqueue({ id: "t1", title: "one", paths: ["src/a.ts"] });
  await board.enqueue({ id: "t2", title: "two", paths: ["src/b.ts"] });
  await board.enqueue({ id: "t3", title: "overlaps both", paths: ["src"] });
  server = await startBoardServer(board, 0);
  a = boardClient(server.url);
  b = boardClient(server.url);
});
afterEach(async () => {
  await server.stop();
  await board.close();
});

describe("board over HTTP", () => {
  it("two separate clients get different tasks, and the overlapping task waits", async () => {
    const [x, y] = await Promise.all([a.next("agent-a"), b.next("agent-b")]);
    expect([x?.taskId, y?.taskId].sort()).toEqual(["t1", "t2"]);
    expect(await a.next("agent-c")).toBeNull();
  });

  it("claim refuses a path another agent holds, and names the holder", async () => {
    await a.next("agent-a"); // t1: src/a.ts
    expect(await b.claim("agent-b", ["src/a.ts"])).toMatchObject({ ok: false, heldBy: "agent-a" });
    expect(await b.claim("agent-b", ["src/c.ts"])).toMatchObject({ ok: true });
  });

  it("heartbeat keeps the lease; complete frees the paths for the overlapping task", async () => {
    const t1 = (await a.next("agent-a"))!;
    const t2 = (await b.next("agent-b"))!;
    expect(await a.heartbeat(t1.claimId, "agent-a")).toBe(true);
    expect(await a.complete(t1.taskId, "agent-a")).toBe(true);
    expect(await b.complete(t2.taskId, "agent-b")).toBe(true);
    expect((await a.next("agent-c"))?.taskId).toBe("t3");
  });

  it("a lease that is not renewed expires on the real clock and the task returns to the queue", async () => {
    const first = (await a.next("agent-a", 40))!;
    await new Promise((r) => setTimeout(r, 80));
    expect(await a.heartbeat(first.claimId, "agent-a")).toBe(false);
    const again = await b.next("agent-b", 60_000);
    expect(again?.taskId).toBe(first.taskId);
  });

  it("status lists every task with its state and holder", async () => {
    await a.next("agent-a");
    const s = await b.status();
    expect(s.find((t) => t.id === "t1")).toMatchObject({ state: "claimed", worker: "agent-a" });
    expect(s.find((t) => t.id === "t3")).toMatchObject({ state: "pending" });
  });

  it("rejects malformed requests without taking the server down", async () => {
    const r = await fetch(server.url + "/next", { method: "POST", body: "not json" });
    expect(r.status).toBe(400);
    expect((await a.status()).length).toBe(3);
  });
});
