import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NETWORK = "cp-sandbox";
export const PROXY_NAME = "cp-proxy";
export const PROXY_URL = `http://${PROXY_NAME}:3128`;
const docker = (...a: string[]) => spawnSync("docker", a, { encoding: "utf8" });

/**
 * Agents run on a network with no way out ("internal"). The only thing on it that can reach the internet is the filter
 * container, which lets listed hosts through. A program that ignores the proxy setting finds no route at all.
 */
export function startSandboxNetwork(allowedHosts: string[]): { blockedHosts(): string[]; stop(): void } {
  if (!allowedHosts.length) throw new Error("A sandbox network needs a list of allowed hosts.");
  stopSandboxNetwork();
  const net = docker("network", "create", "--internal", NETWORK);
  if (net.status !== 0 && !/already exists/.test(net.stderr)) throw new Error(`could not create the sandbox network: ${net.stderr}`);
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "proxy-standalone.mjs");
  const r = docker("run", "-d", "--rm", "--name", PROXY_NAME, "--network", NETWORK, "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=128m",
    "-e", `ALLOWED_HOSTS=${allowedHosts.join(",")}`, "-v", `${file}:/proxy.mjs:ro`, "node:22-alpine", "node", "/proxy.mjs");
  if (r.status !== 0) throw new Error(`could not start the filter: ${r.stderr}`);
  const c = docker("network", "connect", "bridge", PROXY_NAME);
  if (c.status !== 0) throw new Error(`could not give the filter its way out: ${c.stderr}`);
  for (let i = 0; i < 50; i++) { if (docker("logs", PROXY_NAME).stdout.includes("READY")) break; execFileSync("sleep", ["0.2"]); }
  return {
    blockedHosts: () => [...docker("logs", PROXY_NAME).stdout.matchAll(/^BLOCKED (.+)$/gm)].map((m) => m[1]!),
    stop: stopSandboxNetwork,
  };
}

export function stopSandboxNetwork(): void {
  docker("rm", "-f", PROXY_NAME);
  docker("network", "rm", NETWORK);
}
