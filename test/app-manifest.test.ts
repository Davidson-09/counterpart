import { describe, it, expect } from "vitest";
import { diffRows, manifestSchema, passwordHashPlaceholders } from "../src/target/manifest";

const tables = [{ name: "users", key: "id", columns: ["id", "name", "email"] }, { name: "notes", key: "id" }];

describe("app manifest", () => {
  it("accepts a complete manifest and refuses one with no login or no tables", () => {
    const ok = { name: "x", root: ".work/x", fixedNow: "2027-06-15T10:00:00.000Z", env: {}, database: { migrations: ["a.sql"], seed: ["select 1"], tables }, login: { path: "/login", emailLabel: "Email", passwordLabel: "Password", button: "sign in", landsOn: "/dashboard" }, people: [{ slug: "ada", email: "a@x.io", password: "pw" }] };
    expect(manifestSchema.safeParse(ok).success).toBe(true);
    expect(manifestSchema.safeParse({ ...ok, login: undefined }).success).toBe(false);
    expect(manifestSchema.safeParse({ ...ok, database: { ...ok.database, tables: [] } }).success).toBe(false);
  });

  it("reads writes as table.insert, table.update, table.delete between two snapshots", () => {
    const before = { users: [{ id: 1, name: "A", email: "a@x" }], notes: [{ id: 1, text: "hi" }, { id: 2, text: "bye" }] };
    const after = { users: [{ id: 1, name: "Ada", email: "a@x" }], notes: [{ id: 1, text: "hi" }, { id: 3, text: "new" }] };
    expect(diffRows(tables, before, after)).toEqual([
      { op: "users.update", body: { where: { id: "eq.1" }, set: { name: "Ada" } } },
      { op: "notes.insert", body: { text: "new" } },
      { op: "notes.delete", body: { where: { id: "eq.2" }, set: null } },
    ]);
    expect(diffRows(tables, after, after)).toEqual([]);
  });

  it("fills {{bcrypt:password}} in seed statements using the app's own hasher", () => {
    const out = passwordHashPlaceholders(["INSERT INTO u VALUES ('{{bcrypt:pw}}')", "select 1"], (p) => `HASH(${p})`);
    expect(out).toEqual(["INSERT INTO u VALUES ('HASH(pw)')", "select 1"]);
  });
});
