import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateRoutes } from "./bff";

/** Write a slice's mobile routes into the local snapshot of the web app. The real web repo is never touched. */
export function installRoutes(slice: string, contractPath: string, webRoot = ".work/web-ref", opts: { dir?: string; sessionFile?: string; refusalBodies?: boolean } = {}): string[] {
  const dir = opts.dir ?? `phase2/${slice}`;
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  const bindings = JSON.parse(readFileSync(`${dir}/bindings.json`, "utf8"));
  for (const item of Object.values<any>(contract.paths)) for (const op of Object.values<any>(item)) op["x-bind"] = bindings[op.operationId];
  const files = generateRoutes(contract, { session: opts.sessionFile ? readFileSync(opts.sessionFile, "utf8") : undefined, refusalBodies: opts.refusalBodies });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(webRoot, rel)), { recursive: true });
    writeFileSync(path.join(webRoot, rel), text);
  }
  copyFileSync(`${dir}/_adapters.ts`, path.join(webRoot, "app/api/mobile/v1/_adapters.ts"));
  return Object.keys(files);
}
