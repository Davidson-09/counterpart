import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startPostgres } from "../src/stranger/postgres";

// A slice's workspace sits deep inside the factory's folders. Postgres's socket file name must still fit
// the ~103 character limit of Mac and Linux, so the private server cannot keep its socket in that folder.
describe("private Postgres in a deeply nested folder", () => {
  it("starts, answers a query and cleans up even when the folder path is over 110 characters", async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "cp-long-"));
    const deep = path.join(base, "a".repeat(40), "b".repeat(40), "pg-long-name-for-an-app");
    expect(deep.length).toBeGreaterThan(110);
    const pg = await startPostgres({ dir: deep, database: "t" });
    try {
      pg.sql("CREATE TABLE x (n int); INSERT INTO x VALUES (7)");
      expect(pg.rows("SELECT n FROM x")).toEqual([{ n: 7 }]);
    } finally {
      await pg.stop();
      rmSync(base, { recursive: true, force: true });
    }
  }, 90000);
});
