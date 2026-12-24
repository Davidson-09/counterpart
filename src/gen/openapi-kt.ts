/** A typed Kotlin client for an OpenAPI 3.1 document (the subset the factory emits), the sibling of openapi-ts.ts. */
import { sessionCookieName } from "./openapi-ts";
type Schema = any;

const KEYWORDS = new Set(["as", "break", "class", "continue", "do", "else", "false", "for", "fun", "if", "in", "interface", "is", "null", "object", "package", "return", "super", "this", "throw", "true", "try", "typealias", "typeof", "val", "var", "when", "while"]);
const refName = (r: string) => r.split("/").pop()!;
const pascal = (s: string) => s.replace(/(^|[^A-Za-z0-9])([A-Za-z0-9])/g, (_, __, c: string) => c.toUpperCase());

/** A Kotlin name for a field, plus the wire name when the two differ. */
function ident(key: string): { name: string; serial?: string } {
  if (/^[A-Za-z_]\w*$/.test(key)) return { name: KEYWORDS.has(key) ? `\`${key}\`` : key };
  const clean = key.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
  return { name: KEYWORDS.has(clean) ? `\`${clean}\`` : clean, serial: key };
}

type Ctx = { extra: string[]; used: Set<string> };

/** The Kotlin type of a schema, without the trailing `?` (nullability is the caller's business). Also returns whether null is allowed. */
function kt(s: Schema, where: string, ctx: Ctx): { type: string; nullable: boolean } {
  if (!s) return { type: "JsonElement", nullable: false };
  if (s.$ref) return { type: refName(s.$ref), nullable: false };
  if (s.enum) return { type: "String", nullable: s.enum.includes(null) };
  const all: string[] = Array.isArray(s.type) ? s.type : [s.type];
  const nullable = all.includes("null");
  const types = all.filter((t) => t !== "null");
  if (types.length !== 1) return { type: "JsonElement", nullable };
  switch (types[0]) {
    case "string": return { type: "String", nullable };
    case "integer": return { type: "Long", nullable };
    case "number": return { type: "Double", nullable };
    case "boolean": return { type: "Boolean", nullable };
    case "array": return { type: `List<${kt(s.items, where + "Item", ctx).type}>`, nullable };
    case "object": {
      if (!s.properties || !Object.keys(s.properties).length) return { type: "JsonObject", nullable };
      let name = pascal(where);
      while (ctx.used.has(name)) name += "_";
      ctx.used.add(name);
      ctx.extra.push(dataClass(name, s, ctx));
      return { type: name, nullable };
    }
    default: return { type: "JsonElement", nullable };
  }
}

function dataClass(name: string, s: Schema, ctx: Ctx): string {
  const req = new Set<string>(s.required ?? []);
  const fields = Object.entries<Schema>(s.properties ?? {}).map(([k, v]) => {
    const { name: n, serial } = ident(k);
    const t = kt(v, `${name}_${k}`, ctx);
    const optional = !req.has(k) || t.nullable;
    return `    ${serial ? `@SerialName(${JSON.stringify(serial)}) ` : ""}val ${n}: ${t.type}${optional ? "?" : ""}${optional ? " = null" : ""},`;
  });
  return `@Serializable\ndata class ${name}(\n${fields.join("\n")}\n)`;
}

/** `allOf` of references plus extra properties becomes one object with all the properties and required names. */
function flatten(s: Schema, schemas: Record<string, Schema>): Schema {
  if (!s?.allOf) return s;
  const merged: Schema = { type: "object", properties: {}, required: [...(s.required ?? [])] };
  for (const part of s.allOf) {
    const p = flatten(part.$ref ? schemas[refName(part.$ref)] : part, schemas);
    Object.assign(merged.properties, p.properties ?? {});
    merged.required.push(...(p.required ?? []));
  }
  Object.assign(merged.properties, s.properties ?? {});
  return merged;
}

export function generateKotlinClient(doc: any): string {
  const cookie = sessionCookieName(doc);
  const ctx: Ctx = { extra: [], used: new Set(Object.keys(doc.components?.schemas ?? {})) };
  const blocks: string[] = [];
  const all: Record<string, Schema> = doc.components?.schemas ?? {};
  for (const [n, raw] of Object.entries<Schema>(all)) {
    const s = flatten(raw, all);
    if (s.type === "object" && s.properties) blocks.push(dataClass(n, s, ctx));
    else blocks.push(`typealias ${n} = ${kt(s, n, ctx).type}${kt(s, n, ctx).nullable ? "?" : ""}`);
  }
  const methods: string[] = [];
  for (const [p, item] of Object.entries<any>(doc.paths ?? {})) {
    for (const [verb, op] of Object.entries<any>(item)) {
      const params: string[] = [];
      for (const prm of op.parameters ?? []) if (prm.in === "path") params.push(`${ident(prm.name).name}: ${kt(prm.schema, "", ctx).type}`);
      const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
      if (bodySchema) params.push(`body: ${kt(bodySchema, pascal(op.operationId) + "Body", ctx).type}`);
      const query = (op.parameters ?? []).filter((prm: any) => prm.in === "query");
      for (const q of query) params.push(`${ident(q.name).name}: ${kt(q.schema, "", ctx).type}? = null`);
      const okKey = Object.keys(op.responses ?? {}).find((k) => k.startsWith("2"));
      const respSchema = okKey ? op.responses[okKey]?.content?.["application/json"]?.schema : undefined;
      const ret = respSchema ? kt(respSchema, pascal(op.operationId) + "Result", ctx) : null;
      const retType = ret ? ret.type + (ret.nullable ? "?" : "") : "Unit";
      const urlPath = p.replace(/\{([^}]+)\}/g, (_: string, n: string) => "${enc(" + ident(n).name + ")}");
      const qs = query.length ? ` + qs(${query.map((q: any) => `${JSON.stringify(q.name)} to ${ident(q.name).name}`).join(", ")})` : "";
      const call = `request(${JSON.stringify(verb.toUpperCase())}, "${urlPath}"${qs}${bodySchema ? ", json.encodeToJsonElement(body)" : ""})`;
      methods.push(`    suspend fun ${op.operationId}(${params.join(", ")}): ${retType} =\n        ${ret ? `json.decodeFromJsonElement<${retType}>(${call}!!)` : `${call}.let { }`}`);
    }
  }
  return `// Generated from the OpenAPI contract. Do not edit.
package rig

import kotlinx.serialization.*
import kotlinx.serialization.json.*

${[...blocks, ...ctx.extra].join("\n\n")}

class Api(baseUrl: String, token: String) : ApiCore(baseUrl, token${cookie ? `, "${cookie}"` : ""}) {
${methods.join("\n")}
}
`;
}
