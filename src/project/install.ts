import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Child } from "../convert/spawn";
import { spawnGroup } from "../convert/spawn";

export type InstallPlan = { manager: "pnpm" | "npm" | "yarn" | "bun"; command: string; args: string[]; display: string; folder: string };
export type InstallSpawn = (file: string, args: string[], o: { cwd: string; logFile: string; env?: Record<string, string> }) => Child;

/** Which install command the app's own files call for. Package managers other than npm go through npx, so none has to be installed first. */
export function planInstall(web: string): InstallPlan {
  const folder = path.resolve(web), has = (f: string) => existsSync(path.join(folder, f));
  let pm = ""; try { pm = String(JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")).packageManager ?? ""); } catch { /* no package.json */ }
  const make = (manager: InstallPlan["manager"], command: string, args: string[]): InstallPlan => ({ manager, command, args, display: [command, ...args].join(" "), folder });
  if (has("pnpm-lock.yaml") || /^pnpm@/.test(pm)) return make("pnpm", "npx", ["-y", `pnpm@${/^pnpm@(\d+(?:\.\d+){0,2})/.exec(pm)?.[1] ?? "10"}`, "install", "--frozen-lockfile"]);
  if (has("yarn.lock")) return make("yarn", "npx", ["-y", "yarn@1", "install", "--frozen-lockfile"]);
  if (has("bun.lock") || has("bun.lockb")) return make("bun", "npx", ["-y", "bun", "install", "--frozen-lockfile"]);
  if (has("package-lock.json")) return make("npm", "npm", ["ci"]);
  return make("npm", "npm", ["install"]);
}

/** Only what an install needs. Nothing else from the caller's environment (tokens, keys) is passed on. */
function installEnv(): Record<string, string> {
  const keep = ["PATH", "HOME", "TMPDIR", "LANG", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), CI: "1", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", npm_config_update_notifier: "false" };
}

const lastLines = (file: string, n: number) => { try { return readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter(Boolean).slice(-n); } catch { return []; } };

/** Runs the install in the app's folder. Output goes to a log; the latest line is reported as progress. Stop ends the whole install. */
export async function runInstall(plan: InstallPlan, o: { logDir: string; spawn?: InstallSpawn; onProgress?: (t: string) => void; control?: { stopped: boolean }; pollMs?: number; timeoutMs?: number }): Promise<{ ok: true } | { ok: false; message: string }> {
  mkdirSync(o.logDir, { recursive: true });
  const logFile = path.join(o.logDir, "install.log"); writeFileSync(logFile, "");
  const child = (o.spawn ?? ((f, a, x) => spawnGroup(f, a, x)))(plan.command, plan.args, { cwd: plan.folder, logFile, env: installEnv() });
  let finished = false, code = -1;
  void child.done.then((c) => { finished = true; code = c; });
  const started = Date.now();
  let stopped = false, timedOut = false;
  while (!finished) {
    await new Promise((r) => setTimeout(r, o.pollMs ?? 1500));
    if (finished) break;
    const tail = lastLines(logFile, 1)[0]; if (tail) o.onProgress?.(`Installing packages for ${Math.round((Date.now() - started) / 1000)}s: ${tail.slice(0, 120)}`);
    if (o.control?.stopped) { stopped = true; child.kill(); break; }
    if (Date.now() - started > (o.timeoutMs ?? 20 * 60_000)) { timedOut = true; child.kill(); break; }
  }
  if (stopped || timedOut) await Promise.race([child.done, new Promise((r) => setTimeout(r, 6000))]);
  if (stopped) return { ok: false, message: "The install was stopped." };
  if (timedOut) return { ok: false, message: "The install took longer than 20 minutes and was stopped." };
  if (code === 0) return { ok: true };
  return { ok: false, message: `The install failed (exit code ${code}). Last lines: ${lastLines(logFile, 4).join(" | ") || "(no output)"}` };
}
