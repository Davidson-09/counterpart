import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, renameSync } from "node:fs";
import path from "node:path";
import { checkName, type Json, type Store } from "./store";

/**
 * A store kept as plain files: <dir>/<tenant>/<collection>/<id>.json. Survives restarts, so a later reader can see what an earlier run
 * wrote. Names are checked (no slashes, dots or spaces beyond the safe set), so a name can never point outside the folder.
 */
export function fileStore(dir: string): Store {
  const root = path.resolve(dir);
  return {
    tenant(raw) {
      const t = checkName("Tenant id", raw);
      const folder = (c: string) => path.join(root, t, checkName("Collection", c));
      return {
        async put(c, id, v) {
          const f = folder(c); mkdirSync(f, { recursive: true });
          const tmp = path.join(f, `.${checkName("Id", id)}.tmp`);
          writeFileSync(tmp, JSON.stringify(v));
          renameSync(tmp, path.join(f, `${id}.json`));
        },
        async get(c, id) { const f = path.join(folder(c), `${checkName("Id", id)}.json`); return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as Json) : null; },
        async list(c) { const f = folder(c); return existsSync(f) ? readdirSync(f).filter((n) => n.endsWith(".json")).sort().map((n) => JSON.parse(readFileSync(path.join(f, n), "utf8")) as Json) : []; },
        async delete(c, id) { rmSync(path.join(folder(c), `${checkName("Id", id)}.json`), { force: true }); },
      };
    },
  };
}
