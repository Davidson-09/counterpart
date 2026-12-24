/** A Supabase browser-session cookie the reference app accepts, for a stubbed user. */
export function sessionCookie(supabaseUrl: string, user: { id: string; email: string }, token: string) {
  const ref = new URL(supabaseUrl).hostname.split(".")[0];
  const session = {
    access_token: token,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4102444800, // year 2100: never refresh during a run
    refresh_token: `rt-${token}`,
    user: { id: user.id, email: user.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} },
  };
  const value = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
  return { name: `sb-${ref}-auth-token`, value };
}
