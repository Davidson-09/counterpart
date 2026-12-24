// The outbound filter, as a single file with no imports, so it can run inside a container (node:22-alpine).
// ALLOWED_HOSTS=a.com,b.org  ALLOWED_PORTS=443  PORT=3128. Blocked hosts are printed as "BLOCKED <host>".
import http from "node:http";
import net from "node:net";
const allowed = (process.env.ALLOWED_HOSTS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const ports = (process.env.ALLOWED_PORTS ?? "443").split(",").map(Number);
const ok = (host) => { const h = host.toLowerCase().replace(/\.$/, ""); return allowed.some((x) => h === x || h.endsWith("." + x)); };
const server = http.createServer((_q, r) => r.writeHead(405).end("CONNECT only"));
server.on("connect", (req, client, head) => {
  const [host = "", p = "443"] = (req.url ?? "").split(":");
  const port = Number(p);
  if (!ok(host) || !ports.includes(port)) { console.log(`BLOCKED ${host}`); client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
  const up = net.connect(port, host, () => { client.write("HTTP/1.1 200 Connection established\r\n\r\n"); up.write(head); up.pipe(client); client.pipe(up); });
  up.on("error", () => client.destroy());
  client.on("error", () => up.destroy());
});
server.listen(Number(process.env.PORT ?? 3128), "0.0.0.0", () => console.log("READY"));
