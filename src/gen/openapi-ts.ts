type Schema = any;

const refName = (r: string) => r.split("/").pop()!;

function tsType(s: Schema): string {
  if (!s) return "unknown";
  if (s.$ref) return refName(s.$ref);
  if (s.allOf) {
    const { allOf, ...own } = s;
    const parts = allOf.map(tsType);
    if (own.properties) parts.push(tsType(own));
    return parts.join(" & ");
  }
  if (s.enum) return s.enum.map((v: unknown) => JSON.stringify(v)).join(" | ");
  const types: string[] = Array.isArray(s.type) ? s.type : [s.type];
  const parts = types.map((t) => {
    switch (t) {
      case "string": return "string";
      case "integer":
      case "number": return "number";
      case "boolean": return "boolean";
      case "null": return "null";
      case "array": {
        const inner = tsType(s.items);
        return inner.includes(" | ") ? `(${inner})[]` : `${inner}[]`;
      }
      case "object": {
        const req = new Set<string>(s.required ?? []);
        const props = Object.entries<Schema>(s.properties ?? {}).map(([k, v]) => `${JSON.stringify(k).replace(/^"([A-Za-z_]\w*)"$/, "$1")}${req.has(k) ? "" : "?"}: ${tsType(v)}`);
        return props.length ? `{ ${props.join("; ")} }` : "Record<string, unknown>";
      }
      default: return "unknown";
    }
  });
  return parts.join(" | ");
}

/** A typed TypeScript client for an OpenAPI 3.1 document (the subset the factory emits). */
/** The contract may name a cookie ("x-session-cookie") for apps whose own code reads who you are from it. */
export function sessionCookieName(doc: any): string | null {
  const c = doc["x-session-cookie"];
  if (c === undefined) return null;
  if (typeof c !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(c)) throw new Error(`x-session-cookie: not a safe cookie name: ${JSON.stringify(c)}`);
  return c;
}

export function generateClient(doc: any): string {
  const cookie = sessionCookieName(doc);
  const types = Object.entries<Schema>(doc.components?.schemas ?? {}).map(([n, s]) => `export type ${n} = ${tsType(s)};`);
  const methods: string[] = [];
  for (const [p, item] of Object.entries<any>(doc.paths)) {
    for (const [verb, op] of Object.entries<any>(item)) {
      const params: string[] = [];
      for (const prm of op.parameters ?? []) if (prm.in === "path") params.push(`${prm.name}: ${tsType(prm.schema)}`);
      const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
      if (bodySchema) params.push(`body: ${tsType(bodySchema)}`);
      const query = (op.parameters ?? []).filter((prm: any) => prm.in === "query");
      if (query.length) params.push(`query: { ${query.map((q: any) => `${q.name}${q.required ? "" : "?"}: ${tsType(q.schema)}`).join("; ")} }${query.some((q: any) => q.required) ? "" : " = {}"}`);
      const okKey = Object.keys(op.responses ?? {}).find((k) => k.startsWith("2"));
      const respSchema = okKey ? op.responses[okKey]?.content?.["application/json"]?.schema : undefined;
      const ret = respSchema ? tsType(respSchema) : "void";
      const urlPath = "`" + p.replace(/\{([^}]+)\}/g, (_: string, n: string) => "${encodeURIComponent(String(" + n + "))}") + "`";
      const target = query.length ? `${urlPath} + qs(query)` : urlPath;
      methods.push(`    ${op.operationId}(${params.join(", ")}): Promise<${ret}> {\n      return req<${ret}>(${JSON.stringify(verb.toUpperCase())}, ${target}${bodySchema ? ", body" : ""});\n    },`);
    }
  }
  return `// Generated from the OpenAPI contract. Do not edit.
${types.join("\n")}

export class ApiError extends Error {
  constructor(public status: number, public body: unknown) {
    super(\`API error \${status}\`);
  }
}

export interface ApiOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
}

/** Repeats a key for each item of a list and leaves out what was not given. */
function qs(query: Record<string, unknown>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined) p.append(k, String(x));
  const s = p.toString();
  return s ? "?" + s : "";
}

export function createApi(o: ApiOptions) {
  const f = o.fetch ?? fetch;
  async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await f(o.baseUrl + path, {
      method,
      headers: { authorization: \`Bearer \${o.token}\`, "content-type": "application/json"${cookie ? ", cookie: \`" + cookie + "=\${o.token}\`" : ""} },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!r.ok) throw new ApiError(r.status, data);
    return data as T;
  }
  return {
${methods.join("\n")}
  };
}

export type Api = ReturnType<typeof createApi>;
`;
}
