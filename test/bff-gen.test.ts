import { describe, it, expect } from "vitest";
import { generateRoutes } from "../src/gen/bff";

const doc = (ops: Record<string, any>) => ({ paths: ops });
const op = (bind: any, source = "app/actions/leave.ts#create") => ({ operationId: "create", "x-source": source, "x-bind": bind, responses: { "201": {} } });

describe("route generator", () => {
  it("writes one route file per path, calling the existing action with identity from the session", () => {
    const files = generateRoutes(doc({ "/leave/{id}": { patch: op({ args: ["$path.id:number", { leaveType: "$body.leave_type", user_id: "$user.id" }] }) } }));
    expect(Object.keys(files).sort()).toEqual(["app/api/mobile/v1/_session.ts", "app/api/mobile/v1/leave/[id]/route.ts"]);
    const route = files["app/api/mobile/v1/leave/[id]/route.ts"]!;
    expect(route).toContain('import { create } from "@/app/actions/leave";');
    expect(route).toContain("export async function PATCH(");
    expect(route).toContain('await create(Number(params.id), { "leaveType": body?.["leave_type"], "user_id": session.user.id })');
    expect(route).not.toContain("from(");
  });

  it("keeps the text of an unexpected error out of the response, while a refusal the adapter chose keeps its message", () => {
    const route = generateRoutes(doc({ "/leave": { get: op({ args: [] }) } }))["app/api/mobile/v1/leave/route.ts"]!;
    expect(route).toContain('const status = (e as { status?: number }).status;');
    expect(route).toContain('status === undefined ? "failed" : e instanceof Error ? e.message : "failed"');
    expect(route).toContain("status: status ?? 500");
  });

  it("tells the linter that generated files pass untyped action results around", () => {
    const files = generateRoutes(doc({ "/leave": { get: op({ args: [] }) } }));
    expect(files["app/api/mobile/v1/leave/route.ts"]).toContain("eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars");
  });

  it("puts two methods of one path in one file", () => {
    const files = generateRoutes(doc({ "/leave": { get: op({ args: ["$user.id"] }, "app/actions/leave.ts#list"), post: op({ args: [] }) } }));
    const route = files["app/api/mobile/v1/leave/route.ts"]!;
    expect(route).toContain("export async function GET(");
    expect(route).toContain("export async function POST(");
  });

  it.each([
    ["user_id", "$body.user_id"],
    ["userId", "$query.userId"],
    ["tenantId", "$path.tenant"],
    ["departmentName", "$body.department"],
  ])("refuses to take %s from the request", (name, from) => {
    expect(() => generateRoutes(doc({ "/x": { post: op({ args: [{ [name]: from }] }) } }))).toThrow(/identity/);
  });

  it("allows it only when the binding records how it is checked", () => {
    const files = generateRoutes(doc({ "/x": { get: op({ args: ["$query.department"], checked: "intersected with the departments the caller supervises", adapter: "supervised" }) } }));
    expect(files["app/api/mobile/v1/x/route.ts"]).toContain("adapters.supervised");
  });

  it("refuses an operation with no binding rather than guessing its arguments", () => {
    expect(() => generateRoutes(doc({ "/x": { get: { operationId: "x", "x-source": "a.ts#x" } } }))).toThrow(/no binding/);
  });
});

describe("route generator for an app with its own sign-in", () => {
  const open = (bind: any) => ({ operationId: "signIn", "x-source": "app/lib/actions.ts#authenticate", "x-bind": bind, security: [], responses: { "200": {} } });

  it("writes the session reader it is given instead of the Supabase one", () => {
    const files = generateRoutes(doc({ "/leave": { get: op({ args: [] }) } }), { session: "// own reader\nexport async function getSession(req: Request) { return null; }\n" });
    expect(files["app/api/mobile/v1/_session.ts"]).toBe("// own reader\nexport async function getSession(req: Request) { return null; }\n");
  });

  it("leaves out the sign-in check on an operation that is open (security: []), and passes no session", () => {
    const route = generateRoutes(doc({ "/auth/token": { post: open({ args: [{ email: "$body.email", password: "$body.password" }], adapter: "signIn" }) } }))["app/api/mobile/v1/auth/token/route.ts"]!;
    expect(route).not.toContain("unauthenticated");
    expect(route).toContain("adapters.signIn(null, authenticate,");
  });

  it("hands on the body of a refusal when the adapter gives one, so a form can show its field errors", () => {
    const route = generateRoutes(doc({ "/leave": { get: op({ args: [] }) } }), { refusalBodies: true })["app/api/mobile/v1/leave/route.ts"]!;
    expect(route).toContain("(e as { body?: unknown }).body");
  });

  it("is unchanged for the apps that use neither option", () => {
    const route = generateRoutes(doc({ "/leave": { get: op({ args: [] }) } }))["app/api/mobile/v1/leave/route.ts"]!;
    expect(route).not.toContain(".body");
    expect(route).toContain("unauthenticated");
  });
});
