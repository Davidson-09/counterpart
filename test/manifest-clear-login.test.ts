import { describe, it, expect } from "vitest";
import { manifestSchema, loginRowsToClear } from "../src/target/manifest";

const tables = [{ name: "activity_logs", key: "id" }, { name: "users", key: "id" }, { name: "notes", key: "slug" }];

describe("rows the app's own sign-in creates", () => {
  it("are removed after sign-in for the tables the manifest names, so a recording shows only the known data", () => {
    const before = { activity_logs: [{ id: 1 }], users: [{ id: 1 }], notes: [] };
    const after = { activity_logs: [{ id: 1 }, { id: 2 }, { id: 3 }], users: [{ id: 1 }, { id: 9 }], notes: [{ slug: "it's" }] };
    expect(loginRowsToClear(tables, before, after, ["activity_logs"])).toEqual(["DELETE FROM activity_logs WHERE id IN (2, 3)"]);
  });
  it("quotes text keys safely and says nothing when the login added nothing", () => {
    expect(loginRowsToClear(tables, { notes: [] }, { notes: [{ slug: "it's" }] }, ["notes"])).toEqual(["DELETE FROM notes WHERE slug IN ('it''s')"]);
    expect(loginRowsToClear(tables, { activity_logs: [{ id: 1 }] }, { activity_logs: [{ id: 1 }] }, ["activity_logs"])).toEqual([]);
  });
  it("never touches a table the manifest does not name (a session table must survive)", () => {
    expect(loginRowsToClear(tables, { users: [] }, { users: [{ id: 5 }] }, [])).toEqual([]);
  });
  it("is optional in a manifest and defaults to nothing", () => {
    const base = { name: "a", root: "/x", fixedNow: "2027-01-01T00:00:00Z", env: {}, database: { migrations: [], seed: [], tables: [{ name: "t", key: "id" }] },
      login: { path: "/l", emailLabel: "e", passwordLabel: "p", button: "b", landsOn: "/" }, people: [{ slug: "a", email: "a@a", password: "x" }], services: [] };
    expect(manifestSchema.parse(base).database.clearAfterLogin).toEqual([]);
    expect(manifestSchema.parse({ ...base, database: { ...base.database, clearAfterLogin: ["t"] } }).database.clearAfterLogin).toEqual(["t"]);
  });
});
