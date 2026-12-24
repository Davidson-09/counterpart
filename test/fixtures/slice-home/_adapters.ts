// Hand-written: turns what the app's own queries and actions return into what the mobile contract promises.
// The home screen ("/") body is static; its header reads the user (getUser) and offers Sign out. Plus the token sign-in.
import { comparePasswords, signToken } from "@/lib/auth/session";
import { getUser } from "@/lib/db/queries";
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

export async function account(_s: unknown, _a: Action, _args: unknown[]) {
  const u = await getUser(); // the app's own function: reads who you are from the session cookie
  if (!u) throw refuse(401, "unauthenticated");
  return shape(u);
}

export async function signedOut(_s: unknown, signOut: Action, _args: unknown[]) {
  if (!(await getUser())) throw refuse(401, "unauthenticated");
  await signOut(); // the app's own action, as the header's Sign out form calls it
  return { success: true };
}
