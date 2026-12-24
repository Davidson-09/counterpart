/** Small helpers for writing a mobile contract (OpenAPI 3.1) in code: one `op(...)` per screen read or action. */
export type Json = Record<string, any>;
export const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
export const json = (schema: Json) => ({ "application/json": { schema } });
export const err = (description: string, schema = "Error") => ({ description, content: json(ref(schema)) });
export const s = { type: "string" };
export const i = { type: "integer" };
export const query = (name: string, schema: Json = s) => ({ name, in: "query", required: false, schema });

export type OpInput = {
  id: string; source: string; also?: string[]; description: string; params?: Json[]; body?: string;
  ok: [string, string, Json?]; extra?: Record<string, [string, string?]>; effects?: string[]; open?: boolean;
};

export const op = (o: OpInput) => ({
  operationId: o.id,
  "x-source": o.source,
  ...(o.also ? { "x-also": o.also } : {}),
  description: o.description,
  ...(o.effects ? { "x-side-effects": o.effects } : {}),
  ...(o.open ? { security: [] } : {}),
  ...(o.params ? { parameters: o.params } : {}),
  ...(o.body ? { requestBody: { required: true, content: json(ref(o.body)) } } : {}),
  responses: {
    [o.ok[0]]: { description: o.ok[1], ...(o.ok[2] ? { content: json(o.ok[2]) } : {}) },
    ...(o.open ? {} : { "401": err("Not signed in") }),
    ...Object.fromEntries(Object.entries(o.extra ?? {}).map(([k, [d, schema]]) => [k, err(d, schema)])),
  },
});

export function contractDoc(o: { title: string; description: string; paths: Record<string, Record<string, Json>>; schemas: Record<string, Json>; sessionCookie?: string }): Json {
  return {
    openapi: "3.1.0",
    info: { title: o.title, version: "0.1.0", description: o.description },
    servers: [{ url: "/mobile/v1" }],
    security: [{ bearer: [] }],
    ...(o.sessionCookie ? { "x-session-cookie": o.sessionCookie } : {}),
    paths: o.paths,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, schemas: o.schemas },
  };
}
