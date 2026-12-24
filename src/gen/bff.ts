/**
 * Mobile route generator. A route only authenticates, binds arguments and calls the web app's own server action, so the
 * logic stays in one place. Anything that says who the caller is comes from the session, never from the request.
 */
export type Binding = {
  /** One entry per argument of the action: "$user.id", "$profile.department", "$body.x", "$path.id:number", "$query.x", a literal, or an object of these. */
  args: unknown[];
  /** Why it is safe to take an identity-like value from the request. */
  checked?: string;
  /** Name of a function in ./_adapters that runs the call, where the action's result is not the contract's shape. */
  adapter?: string;
};

const ROOT = "app/api/mobile/v1";
const IDENTITY = /user_?id|tenant|department|employee_?id|supervisor_?id|role/i;
const FROM_REQUEST = /^\$(body|path|query)\b/;

function guard(name: string, value: unknown, b: Binding, where: string) {
  if (typeof value === "string" && FROM_REQUEST.test(value) && (IDENTITY.test(name) || IDENTITY.test(value)) && !b.checked) {
    throw new Error(`${where}: identity value "${name}" is taken from the request (${value}); bind it to the session or record how it is checked`);
  }
}

function expr(v: unknown, b: Binding, where: string): string {
  if (Array.isArray(v)) return `[${v.map((x) => expr(x, b, where)).join(", ")}]`;
  if (v && typeof v === "object") {
    return `{ ${Object.entries(v).map(([k, x]) => (guard(k, x, b, where), `${JSON.stringify(k)}: ${expr(x, b, where)}`)).join(", ")} }`;
  }
  if (typeof v !== "string" || !v.startsWith("$")) return JSON.stringify(v);
  const [ref, type] = v.slice(1).split(":");
  const [source, ...rest] = ref!.split(".");
  const key = rest.join(".");
  const base =
    source === "user" ? `session.user.${key}`
    : source === "profile" ? `session.profile.${key}`
    : source === "body" ? (key ? `body?.[${JSON.stringify(key)}]` : "body")
    : source === "path" ? `params.${key}`
    : source === "query" ? `url.searchParams.getAll(${JSON.stringify(key)})`
    : null;
  if (base === null) throw new Error(`${where}: unknown binding ${v}`);
  return type === "number" ? `Number(${base})` : base;
}

const SESSION = `// Generated. Do not edit.
import { createClient } from "@/utils/supabase/server";

/** The caller, from their bearer token. The server client already sends that token to the database. */
export async function getSession(req: Request) {
  if (!/^Bearer\\s+\\S/i.test(req.headers.get("authorization") ?? "")) return null;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data?.user) return null;
  const { data: profile } = await supabase.from("profiles").select("*").eq("user_id", data.user.id).single();
  return profile ? { user: data.user, profile } : null;
}
`;

export type GenerateOptions = {
  /** The text of `_session.ts` for an app that is not on Supabase: it must export `getSession(req)` returning the caller or null. */
  session?: string;
  /** Hand on `error.body` (when an adapter refuses with one) instead of only a message, so a form can show its field errors. */
  refusalBodies?: boolean;
};

export function generateRoutes(contract: any, opts: GenerateOptions = {}): Record<string, string> {
  const files: Record<string, string> = { [`${ROOT}/_session.ts`]: opts.session ?? SESSION };
  for (const [p, item] of Object.entries<any>(contract.paths)) {
    const file = `${ROOT}${p.replace(/\{([^}]+)\}/g, "[$1]")}/route.ts`;
    const imports = new Set<string>();
    const handlers: string[] = [];
    let adapted = false;
    for (const [verb, op] of Object.entries<any>(item)) {
      const where = `${verb.toUpperCase()} ${p}`;
      const b: Binding | undefined = op["x-bind"];
      if (!b) throw new Error(`${where}: no binding for ${op["x-source"]}`);
      const [source, fn] = String(op["x-source"]).split("#");
      // A positional argument taken from the request is judged by the name it is read from.
      for (const a of b.args) if (typeof a === "string") guard(a.split(/[.:]/)[1] ?? "", a, b, where);
      const args = b.args.map((a) => expr(a, b, where)).join(", ");
      const status = Number(Object.keys(op.responses ?? {}).find((k) => k.startsWith("2")) ?? 200);
      imports.add(`import { ${fn} } from "@/${source!.replace(/\.tsx?$/, "")}";`);
      adapted ||= !!b.adapter;
      const call = b.adapter ? `await adapters.${b.adapter}(session, ${fn}, [${args}])` : `await ${fn}(${args})`;
      // An operation with `security: []` is open: it is how the caller gets a token in the first place.
      const isOpen = Array.isArray(op.security) && op.security.length === 0;
      const callText = isOpen ? call.replace("(session,", "(null,") : call;
      handlers.push(`export async function ${verb.toUpperCase()}(req: Request, ctx: { params: Promise<Record<string, string>> }) {
  ${isOpen ? "const session = null;" : "const session = await getSession(req);\n  if (!session) return Response.json({ error: \"unauthenticated\" }, { status: 401 });"}
  const params = await ctx.params;
  const url = new URL(req.url);
  const body = ${verb === "get" ? "undefined" : "await req.json().catch(() => undefined)"} as any;
  try {
    const result = ${callText};
    return ${status === 204 ? "new Response(null, { status: 204 })" : `Response.json(result, { status: ${status} })`};
  } catch (e) {
    const status = (e as { status?: number }).status;
    ${opts.refusalBodies ? "const refusal = (e as { body?: unknown }).body;\n    if (status !== undefined && refusal !== undefined) return Response.json(refusal, { status });\n    " : ""}return Response.json({ error: status === undefined ? "failed" : e instanceof Error ? e.message : "failed" }, { status: status ?? 500 });
  }
}`);
    }
    const up = `@/${ROOT}`;
    files[file] = [
      "/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */",
      "// Generated from the OpenAPI contract. Do not edit.",
      `import { getSession } from "${up}/_session";`,
      ...(adapted ? [`import * as adapters from "${up}/_adapters";`] : []),
      ...imports,
      "",
      handlers.join("\n\n"),
      "",
    ].join("\n");
  }
  return files;
}
