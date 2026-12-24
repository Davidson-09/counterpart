// Hand-written: turns what the app's own actions and queries return into what the mobile contract promises.
import { comparePasswords, signToken } from "@/lib/auth/session";
import { db } from "@/lib/db/drizzle";
import { users } from "@/lib/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";

type Action = (...args: any[]) => Promise<any>;
const refuse = (status: number, message: string, body?: unknown) => Object.assign(new Error(message), { status, body });
const shape = (u: { id: number; name: string | null; email: string; role: string }) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

export async function signedIn(_s: null, _a: Action, [raw]: unknown[]) {
  const p = z.object({ email: z.string().email(), password: z.string().min(8) }).safeParse(raw);
  if (!p.success) throw refuse(401, "invalid credentials");
  const [u] = await db.select().from(users).where(and(eq(users.email, p.data.email), isNull(users.deletedAt))).limit(1);
  if (!u || !(await comparePasswords(p.data.password, u.passwordHash))) throw refuse(401, "invalid credentials");
  const token = await signToken({ user: { id: u.id }, expires: new Date(Date.now() + 24 * 3600 * 1000).toISOString() });
  return { token, user: shape(u) };
}

/** The app's own query already returns the contract's fields; this only turns missing values into null. */
export async function prices(_s: null, getStripePrices: Action, _args: unknown[]) {
  const rows: any[] = await getStripePrices();
  return {
    prices: rows.map((p) => ({
      id: p.id,
      productId: p.productId,
      unitAmount: p.unitAmount ?? null,
      currency: p.currency,
      interval: p.interval ?? null,
      trialPeriodDays: p.trialPeriodDays ?? null,
    })),
  };
}

export async function products(_s: null, getStripeProducts: Action, _args: unknown[]) {
  const rows: any[] = await getStripeProducts();
  return {
    products: rows.map((p) => ({ id: p.id, name: p.name, description: p.description ?? null, defaultPriceId: p.defaultPriceId ?? null })),
  };
}

/**
 * The web's checkoutAction never returns: it ends in next/navigation's redirect(), which throws. The phone cannot follow a
 * redirect, so this catches that one throw and hands back where it pointed. Anything else it throws is passed on.
 */
export async function checkoutStarted(_s: unknown, checkoutAction: Action, [raw]: unknown[]) {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof b.priceId !== "string" || b.priceId === "") throw refuse(422, "priceId is required", { error: "priceId is required" });
  const fd = new FormData();
  fd.set("priceId", b.priceId);
  try {
    await checkoutAction(fd); // the app's own action, called as the web form calls it
  } catch (e) {
    const digest = String((e as { digest?: unknown })?.digest ?? "");
    const m = /^NEXT_REDIRECT;(?:push|replace);(.+);\d{3};?$/.exec(digest);
    if (m) return { url: m[1]! };
    throw e;
  }
  throw refuse(502, "checkout did not redirect");
}
