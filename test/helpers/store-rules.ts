import { type Store } from "../../src/store/store";

/** The rules every store must keep. Returns the first rule broken, or null. */
export async function breaks(open: () => Promise<Store>): Promise<string | null> {
  const s = await open();
  const a = s.tenant("acme"), b = s.tenant("beta");
  await a.put("tasks", "t1", { v: "acme-secret" });
  await b.put("tasks", "t2", { v: "beta-data" });
  if ((await b.get("tasks", "t1")) !== null) return "read another tenant's record by id";
  if ((await b.list("tasks")).some((r) => (r as { v: string }).v === "acme-secret")) return "listed another tenant's record";
  await b.put("tasks", "t1", { v: "beta-overwrite" });
  if (((await a.get("tasks", "t1")) as { v: string }).v !== "acme-secret") return "overwrote another tenant's record with the same id";
  await b.delete("tasks", "t1");
  if ((await a.get("tasks", "t1")) === null) return "deleted another tenant's record";
  if ((await a.list("tasks")).length !== 1) return "own list is wrong";
  for (const bad of ["", " ", "a b", "x'; drop table records;--", "../x"]) {
    try { s.tenant(bad); return `accepted tenant id ${JSON.stringify(bad)}`; } catch { /* refused, good */ }
  }
  return null;
}

