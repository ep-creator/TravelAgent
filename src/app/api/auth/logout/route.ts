import { cookies } from "next/headers";
import { defaultAuthStore } from "@/lib/auth/db";
import { extractCookieToken, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";

export async function POST(req: Request) {
  if (!verifySameOrigin(req)) {
    return Response.json({ error: "Origem inválida." }, { status: 403 });
  }
  const token = await extractCookieToken(req);
  if (token) defaultAuthStore().revokeSession(token);
  (await cookies()).set(SESSION_COOKIE, "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
  return Response.json({ ok: true });
}
