// Generated for stranger2-ref. Its web sign-in keeps a signed session value in the "session" cookie; the phone sends the same
// value as a bearer (and as the cookie, so the app's own code sees it), and the app's own verifier judges it.
import { verifyToken } from "@/lib/auth/session";

export async function getSession(req: Request) {
  const m = /^Bearer\s+(\S+)/i.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  try {
    const t = await verifyToken(m[1]!);
    if (typeof t?.user?.id !== "number" || new Date(t.expires) < new Date()) return null;
    return { user: { id: t.user.id }, profile: {} };
  } catch {
    return null;
  }
}
