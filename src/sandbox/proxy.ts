import http from "node:http";
import net from "node:net";
import { hostAllowed } from "./policy";

/** A small filter for outbound traffic: CONNECT to a listed host passes through, anything else gets 403 and is reported. */
export async function startEgressProxy(o: { allowedHosts: string[]; onBlock: (host: string) => void; port?: number; allowPorts?: number[] }): Promise<{ port: number; close(): Promise<void> }> {
  const ports = o.allowPorts ?? [443];
  const server = http.createServer((_q, r) => { r.writeHead(405).end("CONNECT only"); });
  server.on("connect", (req, client, head) => {
    const [host = "", p = "443"] = (req.url ?? "").split(":");
    const port = Number(p);
    if (!hostAllowed(host, o.allowedHosts) || !ports.includes(port)) {
      o.onBlock(host);
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const up = net.connect(port, host, () => { client.write("HTTP/1.1 200 Connection established\r\n\r\n"); up.write(head); up.pipe(client); client.pipe(up); });
    up.on("error", () => client.destroy());
    client.on("error", () => up.destroy());
  });
  await new Promise<void>((r) => server.listen(o.port ?? 0, "127.0.0.1", r));
  return { port: (server.address() as net.AddressInfo).port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}
