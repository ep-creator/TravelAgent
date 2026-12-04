import { cookies } from "next/headers";
import { z } from "zod";
import { AuthError, defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";
import { authLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";
import { defaultTripStore } from "@/lib/trip/store";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const SetupSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(10).max(200),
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

  const parsed = SetupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: msg(req).fillAccount }, { status: 400 });
  }

  try {
    const store = defaultAuthStore();
    const user = store.createFirstAdmin(parsed.data);
    const claimedTrips = await defaultTripStore().claimUnowned(user.id);
    const session = store.createSession(user.id, req.headers.get("user-agent"));
    (await cookies()).set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return Response.json({ user, claimedTrips }, { status: 201 });
  } catch (e) {
    if (e instanceof AuthError) return Response.json({ error: localizeError(e.message, localeFromRequest(req)) }, { status: e.status });
    throw e;
  }
}
