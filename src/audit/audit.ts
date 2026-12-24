import { createHash } from "node:crypto";
import type { TenantStore } from "../store/store";

/**
 * Append-only record of what agents and people did, kept per account. Each entry carries the hash of the one before,
 * so an edited or removed entry is noticed. Secrets are blanked before anything is written.
 */
export type AuditInput = { at: number; actor: string; action: string; target: string; detail?: Record<string, unknown> };
export type AuditEntry = AuditInput & { id: string; seq: number; prev: string; hash: string };

const COLL = "audit";
const ANCHOR = "audit-anchor";
const SECRET_NAME = /pass(word)?|secret|token|api[-_]?key|authorization|credential|private/i;
const SECRET_SHAPE = /sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----/g;

export function redact(v: unknown, name = ""): unknown {
  if (SECRET_NAME.test(name) && typeof v !== "number" && typeof v !== "boolean") return "[hidden]";
  if (typeof v === "string") return v.replace(SECRET_SHAPE, "[hidden]");
  if (Array.isArray(v)) return v.map((x) => redact(x));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k)]));
  return v;
}

const hashOf = (e: Omit<AuditEntry, "hash">): string => createHash("sha256").update(JSON.stringify([e.id, e.seq, e.at, e.actor, e.action, e.target, e.detail ?? null, e.prev])).digest("hex");
const GENESIS = "0".repeat(64);

export const readAudit = async (t: TenantStore): Promise<AuditEntry[]> => ((await t.list(COLL)) as AuditEntry[]).sort((a, b) => a.seq - b.seq);

export async function appendAudit(t: TenantStore, i: AuditInput): Promise<AuditEntry> {
  const log = await readAudit(t);
  const last = log[log.length - 1];
  const anchor = (await t.get(ANCHOR, "head")) as { seq: number; hash: string } | null;
  const seq = last ? last.seq + 1 : anchor ? anchor.seq + 1 : 1;
  const base: Omit<AuditEntry, "hash"> = {
    id: String(seq).padStart(10, "0"), seq, at: i.at, actor: i.actor, action: i.action, target: i.target,
    ...(i.detail ? { detail: redact(i.detail) as Record<string, unknown> } : {}),
    prev: last ? last.hash : anchor ? anchor.hash : GENESIS,
  };
  const entry = { ...base, hash: hashOf(base) };
  await t.put(COLL, entry.id, entry);
  return entry;
}

export async function verifyAudit(t: TenantStore): Promise<{ ok: true; entries: number } | { ok: false; at: number; why: string }> {
  const log = await readAudit(t);
  const anchor = (await t.get(ANCHOR, "head")) as { seq: number; hash: string } | null;
  let prev = anchor ? anchor.hash : GENESIS;
  let seq = anchor ? anchor.seq : 0;
  for (const e of log) {
    if (e.seq !== seq + 1) return { ok: false, at: e.seq, why: `an entry is missing before number ${e.seq}` };
    if (e.prev !== prev) return { ok: false, at: e.seq, why: `entry ${e.seq} does not follow the one before it` };
    const { hash, ...rest } = e;
    if (hashOf(rest) !== hash) return { ok: false, at: e.seq, why: `entry ${e.seq} was changed after it was written` };
    prev = hash; seq = e.seq;
  }
  return { ok: true, entries: log.length };
}

/** Default keep time: one year. Long enough to look back over a full review cycle and to investigate something found late, short enough not to hoard records. */
export const DEFAULT_RETENTION_DAYS = 365;

/** Delete entries older than `days` (default one year); remember where the removed part ended so what is left still verifies. Returns how many went. */
export async function enforceRetention(t: TenantStore, o: { now: number; days?: number }): Promise<number> {
  const log = await readAudit(t);
  const cutoff = o.now - (o.days ?? DEFAULT_RETENTION_DAYS) * 86_400_000;
  const drop: AuditEntry[] = [];
  for (const e of log) { if (e.at < cutoff) drop.push(e); else break; }
  if (!drop.length) return 0;
  const lastDropped = drop[drop.length - 1]!;
  await t.put(ANCHOR, "head", { seq: lastDropped.seq, hash: lastDropped.hash });
  for (const e of drop) await t.delete(COLL, e.id);
  return drop.length;
}
