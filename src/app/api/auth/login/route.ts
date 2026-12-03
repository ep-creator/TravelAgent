import { cookies } from "next/headers";
import { z } from "zod";
import { defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";
import { authLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";

const LoginSchema = z.object({
  email: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(200),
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

  const parsed = LoginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Informe e-mail e senha." }, { status: 400 });
  }

  const store = defaultAuthStore();
  const user = store.authenticate(parsed.data.email, parsed.data.password);
  if (!user) {
    return Response.json({ error: "E-mail ou senha incorretos." }, { status: 401 });
  }

  const session = store.createSession(user.id, req.headers.get("user-agent"));
  (await cookies()).set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
  return Response.json({ user });
}
