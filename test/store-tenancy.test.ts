import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { memoryStore, pgStore, type Store } from "../src/store/store";
import { fileStore } from "../src/store/file";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { leakyStoreForTest } from "../src/store/leaky";
import { breaks } from "./helpers/store-rules";

const stores: [string, () => Promise<Store>][] = [
  ["memory", async () => memoryStore()],
  ["files on disk", async () => fileStore(mkdtempSync(path.join(os.tmpdir(), "fs-store-")))],
  ["postgres (PGlite)", async () => pgStore(new PGlite())],
];

describe("tenant separation", () => {
  for (const [name, open] of stores) it(`${name}: no tenant can read, list, overwrite or delete another's records`, async () => {
    expect(await breaks(open)).toBeNull();
  });

  it("the check itself works: a store that forgets the tenant filter is caught (planted cross-account read)", async () => {
    expect(await breaks(async () => leakyStoreForTest(new PGlite()))).toBe("read another tenant's record by id");
  });

  it("postgres: the database itself refuses a query with no tenant set (row level security)", async () => {
    const db = new PGlite();
    const s = await pgStore(db);
    await s.tenant("acme").put("tasks", "t1", { v: 1 });
    const rows = await s.rawAsRestrictedRole("select * from records");
    expect(rows).toHaveLength(0);
    const own = await s.rawAsRestrictedRole("select * from records", "acme");
    expect(own).toHaveLength(1);
  });
});

// Runs against a real Postgres when COUNTERPART_TEST_PG_URL is set (a throwaway database, never a real one).
import { connectPostgres } from "../src/store/connect";
describe.skipIf(!process.env.COUNTERPART_TEST_PG_URL)("tenant separation on a real Postgres", () => {
  it("keeps every rule, and the database refuses a query with no tenant set", async () => {
    const db = connectPostgres(process.env.COUNTERPART_TEST_PG_URL!);
    try {
      await db.transaction(async (q) => { await q.query("drop table if exists records"); });
      expect(await breaks(async () => pgStore(db))).toBeNull();
      const s = await pgStore(db);
      expect(await s.rawAsRestrictedRole("select * from records")).toHaveLength(0);
    } finally { await db.end(); }
  });
});
