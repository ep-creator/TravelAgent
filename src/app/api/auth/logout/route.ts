import { cookies } from "next/headers";
import { defaultAuthStore } from "@/lib/auth/db";
import { extractCookieToken, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";
import { msg } from "@/lib/i18n/api";

export async function POST(req: Request) {
  if (!verifySameOrigin(req)) {
    return Response.json({ error: msg(req).badOrigin }, { status: 403 });
  }
  const token = await extractCookieToken(req);
  if (token) defaultAuthStore().revokeSession(token);
  (await cookies()).set(SESSION_COOKIE, "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
  return Response.json({ ok: true });
}
