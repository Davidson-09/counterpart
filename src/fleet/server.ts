import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Board } from "./board";

export type BoardServer = { url: string; stop(): Promise<void> };

const DEFAULT_LEASE_MS = 15 * 60_000;

/** The claim board over HTTP on loopback, so agents in separate processes share one board. The server's clock is the clock. */
export async function startBoardServer(board: Board, port: number): Promise<BoardServer> {
  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      try {
        const url = new URL(req.url ?? "/", "http://x");
        if (req.method === "GET" && url.pathname === "/status") return send(200, await board.status(new Date()));
        if (req.method !== "POST") return send(404, { error: "not found" });
        let b: any;
        try {
          b = JSON.parse(raw || "{}");
        } catch {
          return send(400, { error: "body is not JSON" });
        }
        const now = new Date();
        const leaseMs = Number(b.leaseMs) > 0 ? Number(b.leaseMs) : DEFAULT_LEASE_MS;
        switch (url.pathname) {
          case "/next":
            if (typeof b.worker !== "string") return send(400, { error: "worker required" });
            return send(200, await board.next({ worker: b.worker, leaseMs, now }));
          case "/claim":
            if (typeof b.worker !== "string" || !Array.isArray(b.paths)) return send(400, { error: "worker and paths required" });
            return send(200, await board.claim({ worker: b.worker, paths: b.paths.map(String), leaseMs, now }));
          case "/heartbeat":
            return send(200, { ok: await board.heartbeat({ claimId: Number(b.claimId), worker: String(b.worker), leaseMs, now }) });
          case "/release":
            return send(200, { ok: await board.release({ claimId: Number(b.claimId), worker: String(b.worker) }) });
          case "/complete":
            return send(200, { ok: await board.complete({ taskId: String(b.taskId), worker: String(b.worker) }) });
          default:
            return send(404, { error: "not found" });
        }
      } catch (e) {
        send(500, { error: e instanceof Error ? e.message : "error" });
      }
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((r) => server.close(() => r())),
  };
}
