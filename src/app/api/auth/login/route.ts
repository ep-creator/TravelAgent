import { cookies } from "next/headers";
import { z } from "zod";
import { defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";
import { authLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const LoginSchema = z.object({
  email: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  if (!isAuthEnabled()) {
    return Response.json({ error: msg(req).authDisabled }, { status: 400 });
  }
  if (!verifySameOrigin(req)) {
    return Response.json({ error: msg(req).badOrigin }, { status: 403 });
  }
  const limit = authLimiter.check(clientKey(req));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const parsed = LoginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: msg(req).missingCredentials }, { status: 400 });
  }

  const store = defaultAuthStore();
  const user = store.authenticate(parsed.data.email, parsed.data.password);
  if (!user) {
    return Response.json({ error: msg(req).wrongCredentials }, { status: 401 });
  }

  const session = store.createSession(user.id, req.headers.get("user-agent"));
  (await cookies()).set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
  return Response.json({ user });
}
