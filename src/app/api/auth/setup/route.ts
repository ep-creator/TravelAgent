import { cookies } from "next/headers";
import { z } from "zod";
import { AuthError, defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";
import { authLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";
import { defaultTripStore } from "@/lib/trip/store";

const SetupSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(10).max(200),
});

export async function POST(req: Request) {
  if (!isAuthEnabled()) {
    return Response.json({ error: "Autenticação desativada." }, { status: 400 });
  }
  if (!verifySameOrigin(req)) {
    return Response.json({ error: "Origem inválida." }, { status: 403 });
  }
  const limit = authLimiter.check(clientKey(req));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);

  const parsed = SetupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Preencha nome, e-mail válido e senha com pelo menos 10 caracteres." }, { status: 400 });
  }

  try {
    const store = defaultAuthStore();
    const user = store.createFirstAdmin(parsed.data);
    const claimedTrips = await defaultTripStore().claimUnowned(user.id);
    const session = store.createSession(user.id, req.headers.get("user-agent"));
    (await cookies()).set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return Response.json({ user, claimedTrips }, { status: 201 });
  } catch (e) {
    if (e instanceof AuthError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
