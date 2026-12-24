/** A typed Swift client for an OpenAPI 3.1 document (the subset the factory emits), the sibling of openapi-ts.ts and openapi-kt.ts. */
import { sessionCookieName } from "./openapi-ts";
type Schema = any;

const KEYWORDS = new Set(["associatedtype", "class", "deinit", "enum", "extension", "fileprivate", "func", "import", "init", "inout", "internal", "let", "open", "operator", "private", "precedencegroup", "protocol", "public", "rethrows", "static", "struct", "subscript", "typealias", "var", "break", "case", "catch", "continue", "default", "defer", "do", "else", "fallthrough", "for", "guard", "if", "in", "repeat", "return", "throw", "switch", "where", "while", "Any", "as", "await", "false", "is", "nil", "self", "Self", "super", "throws", "true", "try", "Type", "Protocol"]);
/** Names that would hide a Swift or Foundation type, or one of the rig's own, if a schema used them. */
const RESERVED = new Set(["Error", "Result", "Data", "Date", "URL", "Decodable", "Encodable", "Codable", "Optional", "Array", "Dictionary", "Set", "String", "Int", "Double", "Bool", "Any", "AnyObject", "Task", "Never", "Void", "Type", "Self", "Character", "Substring", "UUID", "Decimal", "Locale", "Calendar", "TimeZone", "Api", "ApiCore", "ApiError", "JSONValue", "UiNode", "Sem", "Screen", "ScreenContext", "Coordinates", "Intl", "App", "RouteDef", "Session"]);
const safe = (n: string) => (RESERVED.has(n) ? `${n}_` : n);
const refName = (r: string) => safe(r.split("/").pop()!);
const pascal = (s: string) => s.replace(/(^|[^A-Za-z0-9])([A-Za-z0-9])/g, (_, __, c: string) => c.toUpperCase());

/** A Swift name for a field, plus the wire name when the two differ. */
function ident(key: string): { name: string; serial?: string } {
  if (/^[A-Za-z_]\w*$/.test(key)) return { name: KEYWORDS.has(key) ? `\`${key}\`` : key };
  const clean = key.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
  return { name: KEYWORDS.has(clean) ? `\`${clean}\`` : clean, serial: key };
}

type Ctx = { extra: string[]; used: Set<string> };

/** The Swift type of a schema, without the trailing `?` (optionality is the caller's business). Also returns whether null is allowed. */
function sw(s: Schema, where: string, ctx: Ctx): { type: string; nullable: boolean } {
  if (!s) return { type: "JSONValue", nullable: false };
  if (s.$ref) return { type: refName(s.$ref), nullable: false };
  if (s.enum) return { type: "String", nullable: s.enum.includes(null) };
  const all: string[] = Array.isArray(s.type) ? s.type : [s.type];
  const nullable = all.includes("null");
  const types = all.filter((t) => t !== "null");
  if (types.length !== 1) return { type: "JSONValue", nullable };
  switch (types[0]) {
    case "string": return { type: "String", nullable };
    case "integer": return { type: "Int", nullable };
    case "number": return { type: "Double", nullable };
    case "boolean": return { type: "Bool", nullable };
    case "array": return { type: `[${sw(s.items, where + "Item", ctx).type}]`, nullable };
    case "object": {
      if (!s.properties || !Object.keys(s.properties).length) return { type: "[String: JSONValue]", nullable };
      let name = pascal(where);
      while (ctx.used.has(name)) name += "_";
      ctx.used.add(name);
      ctx.extra.push(structOf(name, s, ctx));
      return { type: name, nullable };
    }
    default: return { type: "JSONValue", nullable };
  }
}

function structOf(name: string, s: Schema, ctx: Ctx): string {
  const req = new Set<string>(s.required ?? []);
  const keys: { name: string; serial?: string }[] = [];
  const fields = Object.entries<Schema>(s.properties ?? {}).map(([k, v]) => {
    const id = ident(k);
    keys.push(id);
    const t = sw(v, `${name}_${k}`, ctx);
    const optional = !req.has(k) || t.nullable;
    return optional ? `    var ${id.name}: ${t.type}?` : `    let ${id.name}: ${t.type}`;
  });
  const coding = keys.some((k) => k.serial) ? `\n    enum CodingKeys: String, CodingKey { case ${keys.map((k) => (k.serial ? `${k.name} = ${JSON.stringify(k.serial)}` : k.name)).join(", ")} }` : "";
  return `struct ${name}: Codable {\n${fields.join("\n")}${coding}\n}`;
}

/** `allOf` of references plus extra properties becomes one object with all the properties and required names. */
function flatten(s: Schema, schemas: Record<string, Schema>): Schema {
  if (!s?.allOf) return s;
  const merged: Schema = { type: "object", properties: {}, required: [...(s.required ?? [])] };
  for (const part of s.allOf) {
    const p = flatten(part.$ref ? schemas[part.$ref.split("/").pop()!] : part, schemas);
    Object.assign(merged.properties, p.properties ?? {});
    merged.required.push(...(p.required ?? []));
  }
  Object.assign(merged.properties, s.properties ?? {});
  return merged;
}

export function generateSwiftClient(doc: any): string {
  const cookie = sessionCookieName(doc);
  const ctx: Ctx = { extra: [], used: new Set(Object.keys(doc.components?.schemas ?? {}).map(safe)) };
  const blocks: string[] = [];
  const all: Record<string, Schema> = doc.components?.schemas ?? {};
  for (const [raw0, raw] of Object.entries<Schema>(all)) {
    const n = safe(raw0);
    const s = flatten(raw, all);
    if (s.type === "object" && s.properties) blocks.push(structOf(n, s, ctx));
    else {
      const t = sw(s, n, ctx);
      blocks.push(`typealias ${n} = ${t.type}${t.nullable ? "?" : ""}`);
    }
  }
  const methods: string[] = [];
  for (const [p, item] of Object.entries<any>(doc.paths ?? {})) {
    for (const [verb, op] of Object.entries<any>(item)) {
      const params: string[] = [];
      for (const prm of op.parameters ?? []) if (prm.in === "path") params.push(`${ident(prm.name).name}: ${sw(prm.schema, "", ctx).type}`);
      const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
      if (bodySchema) params.push(`body: ${sw(bodySchema, pascal(op.operationId) + "Body", ctx).type}`);
      const query = (op.parameters ?? []).filter((prm: any) => prm.in === "query");
      for (const q of query) params.push(`${ident(q.name).name}: ${sw(q.schema, "", ctx).type}? = nil`);
      const okKey = Object.keys(op.responses ?? {}).find((k) => k.startsWith("2"));
      const respSchema = okKey ? op.responses[okKey]?.content?.["application/json"]?.schema : undefined;
      const ret = respSchema ? sw(respSchema, pascal(op.operationId) + "Result", ctx) : null;
      const urlPath = p.replace(/\{([^}]+)\}/g, (_: string, n: string) => "\\(enc(" + ident(n).name + "))");
      const qs = query.length ? ` + qs([${query.map((q: any) => `(${JSON.stringify(q.name)}, ${ident(q.name).name})`).join(", ")}])` : "";
      const call = `request(${JSON.stringify(verb.toUpperCase())}, "${urlPath}"${qs}${bodySchema ? ", body: try encodeBody(body)" : ""})`;
      const sig = `func ${op.operationId}(${params.join(", ")}) async throws`;
      if (!ret) methods.push(`    ${sig} {\n        _ = try await ${call}\n    }`);
      else if (ret.nullable) methods.push(`    ${sig} -> ${ret.type}? {\n        try decodeOptional(${ret.type}.self, from: try await ${call})\n    }`);
      else methods.push(`    ${sig} -> ${ret.type} {\n        try decode(${ret.type}.self, from: try await ${call})\n    }`);
    }
  }
  return `// Generated from the OpenAPI contract. Do not edit.
import Foundation

${[...blocks, ...ctx.extra].join("\n\n")}

final class Api: ApiCore {
    init(baseUrl: String, token: String) {
        super.init(baseUrl: baseUrl, token: token, sessionCookie: ${cookie ? JSON.stringify(cookie) : "nil"})
    }

${methods.join("\n")}
}
`;
}
