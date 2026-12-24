import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { createServer } from "node:net";
import path from "node:path";

const BIN = process.env.PG_BIN ?? "/opt/homebrew/opt/postgresql@17/bin";

export type PrivatePostgres = {
  /** postgres://… for the app under test. Loopback only, trust auth, TLS on (some apps hard-code ssl: 'require'). */
  url: string;
  port: number;
  /** Run SQL as the superuser, for resets between journeys. */
  sql(statement: string): void;
  /** The rows a SELECT returns, as objects. */
  rows(select: string): any[];
  stop(): Promise<void>;
};

const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); s.on("error", rej); });
const run = (cmd: string, args: string[]) => execFileSync(path.join(BIN, cmd), args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "en_US.UTF-8", LANG: "en_US.UTF-8" } }).toString();

/**
 * A private Postgres cluster of its own: a fresh data directory, a free port, loopback only, a self-signed certificate.
 * It never touches an existing database. `stop()` shuts it down and deletes the directory.
 */
export async function startPostgres(opts: { dir: string; database?: string }): Promise<PrivatePostgres> {
  const dir = path.resolve(opts.dir);
  const database = opts.database ?? "stranger";
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const data = path.join(dir, "data");
  run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
  execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "30", "-subj", "/CN=localhost", "-keyout", path.join(data, "server.key"), "-out", path.join(data, "server.crt")], { stdio: "ignore" });
  chmodSync(path.join(data, "server.key"), 0o600);
  // The socket file name must fit ~103 characters, and a slice workspace is nested deep, so the socket gets a short folder of its own.
  const sockDir = mkdtempSync(path.join(os.platform() === "win32" ? os.tmpdir() : "/tmp", "cpg-"));
  const port = await freePort();
  appendFileSync(path.join(data, "postgresql.conf"), `\nlisten_addresses = '127.0.0.1'\nport = ${port}\nunix_socket_directories = '${sockDir}'\nssl = on\nssl_cert_file = 'server.crt'\nssl_key_file = 'server.key'\nfsync = off\n`);
  run("pg_ctl", ["-D", data, "-l", path.join(dir, "postgres.log"), "-w", "start"]);
  const psql = (db: string, statement: string) => run("psql", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-c", statement]);
  psql("postgres", `CREATE DATABASE ${database}`);
  return {
    url: `postgres://postgres@127.0.0.1:${port}/${database}`,
    port,
    sql: (statement) => void psql(database, statement),
    rows: (select) => JSON.parse(run("psql", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${select}) t`]).trim()),
    async stop() {
      try { run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]); } catch { /* already stopped */ }
      rmSync(dir, { recursive: true, force: true });
      rmSync(sockDir, { recursive: true, force: true });
    },
  };
}
