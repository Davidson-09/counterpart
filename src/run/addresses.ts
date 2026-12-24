import { existsSync, readFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import path from "node:path";

/** This computer's usable IPv4 addresses, the Wi-Fi interface (en0) first. Not localhost, not IPv6, not the self-assigned 169.254 ones. */
export function lanIPv4(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  const names = Object.keys(ifaces).sort((a, b) => (a === "en0" ? -1 : b === "en0" ? 1 : 0));
  return names.flatMap((n) => (ifaces[n] ?? []).filter((i) => i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254.")).map((i) => i.address));
}

export type Target = "phone" | "android" | "ios";

/** Where the phone app finds the server. Each target sees this computer under a different name. */
export function apiUrl(target: Target, port: number, lan: string[]): string {
  const host = target === "android" ? "10.0.2.2" : target === "ios" ? "localhost" : lan[0];
  if (!host) throw new Error("This computer has no network address a phone could use. Connect it to the same Wi-Fi as the phone (not just a cable or VPN) and try again.");
  return `http://${host}:${port}/api/mobile/v1`;
}

/** The packages the app asks for (its own and its tools) that are not installed yet, so a rebuild that adds one gets it installed too. */
export function missingPackages(appDir: string): string[] {
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {};
  try { pkg = JSON.parse(readFileSync(path.join(appDir, "package.json"), "utf8")); } catch { return []; }
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => !existsSync(path.join(appDir, "node_modules", n)));
}
