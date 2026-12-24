import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { checkName } from "../store/store";

/** A worker run that offers a live monitor. Each run writes one small file so a monitor can find it. */
export type RunInfo = { id: string; url: string; slice: string; harness: string; startedAt: string; pid: number; /** The project (tenant) the run works for. */ tenant?: string };

export function registerRun(home: string, r: RunInfo): void {
  const dir = path.join(path.resolve(home), "runs");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${checkName("Run id", r.id)}.json`), JSON.stringify(r));
}
export function unregisterRun(home: string, id: string): void { rmSync(path.join(path.resolve(home), "runs", `${checkName("Run id", id)}.json`), { force: true }); }

export function listRuns(home: string): RunInfo[] {
  const dir = path.join(path.resolve(home), "runs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(path.join(dir, n), "utf8")) as RunInfo).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
