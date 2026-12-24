import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type WebHandle = {
  url: string;
  /** Hosts the app tried to reach and the guard refused. A passing run has none. */
  blocked(): string[];
  output(): string;
  stop(): Promise<void>;
};

const GUARD = fileURLToPath(new URL("./guard.cjs", import.meta.url));

/**
 * Start the reference web app (the snapshot, never the original repo) with its backend redirected to
 * `backendUrl`. Only a minimal environment is passed in: nothing from the caller's own environment.
 */
export async function startWeb(opts: { webRoot: string; backendUrl: string; port: number; fixedNow?: string; env?: Record<string, string>; readyTimeoutMs?: number }): Promise<WebHandle> {
  const { backendUrl, port } = opts;
  const webRoot = path.resolve(opts.webRoot);
  const base = `http://localhost:${port}`;
  const blockLog = path.join(mkdtempSync(path.join(tmpdir(), "cp-web-")), "blocked.log");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    NODE_OPTIONS: `--require ${GUARD}`,
    CP_BLOCK_LOG: blockLog,
    ...(opts.fixedNow ? { CP_FIXED_NOW: opts.fixedNow } : {}),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: backendUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-test-key",
    EMAIL_NOTIFICATIONS_ENABLED: "false",
    NOTIFICATION_EMAIL_VIA_FUNCTION: "false",
    NEXT_PUBLIC_APP_URL: base,
    NEXT_PUBLIC_BASE_URL: base,
    NEXT_PUBLIC_SITE_URL: base,
    APP_URL: base,
    PORT: String(port),
    ...opts.env,
  };
  const child: ChildProcess = spawn(path.join(webRoot, "node_modules/.bin/next"), ["dev", "-p", String(port)], { cwd: webRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.on("error", (e) => (out += `spawn error: ${e.message}\n`));
  child.stdout?.on("data", (d) => (out += d));
  child.stderr?.on("data", (d) => (out += d));

  const deadline = Date.now() + (opts.readyTimeoutMs ?? 120_000);
  while (!/Ready in|✓ Ready/.test(out)) {
    if (child.exitCode !== null) throw new Error(`web app exited early:\n${out.slice(-2000)}`);
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`web app not ready in time:\n${out.slice(-2000)}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    url: base,
    blocked: () => (existsSync(blockLog) ? readFileSync(blockLog, "utf8").split("\n").filter(Boolean) : []),
    output: () => out,
    stop: () =>
      new Promise((res) => {
        if (child.exitCode !== null) return res();
        child.once("exit", () => res());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000);
      }),
  };
}
