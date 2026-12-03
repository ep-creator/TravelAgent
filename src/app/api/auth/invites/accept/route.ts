import { cookies } from "next/headers";
import { z } from "zod";
import { AuthError, defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled, SESSION_COOKIE, sessionCookieOptions, verifySameOrigin } from "@/lib/auth/session";
import { authLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";

const AcceptSchema = z.object({
  token: z.string().trim().min(10),
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(10).max(200),
});

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token")?.trim() ?? "";
  if (!token) return Response.json({ error: "Token ausente." }, { status: 400 });
  const invite = defaultAuthStore().getInviteByToken(token);
  if (!invite) return Response.json({ error: "Convite inválido ou revogado." }, { status: 404 });
  if (!invite.valid) return Response.json({ error: invite.reason ?? "Convite indisponível." }, { status: 410 });
  return Response.json({ valid: true, email: invite.email, expiresAt: invite.expiresAt });
}

export async function POST(req: Request) {
  if (!isAuthEnabled()) return Response.json({ error: "Autenticação desativada." }, { status: 400 });
  if (!verifySameOrigin(req)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const limit = authLimiter.check(clientKey(req));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);

  const parsed = AcceptSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Preencha nome, e-mail válido e senha com pelo menos 10 caracteres." }, { status: 400 });
  }

  const store = defaultAuthStore();
  try {
    const user = store.acceptInvite(parsed.data);
    const session = store.createSession(user.id, req.headers.get("user-agent"));
    (await cookies()).set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return Response.json({ user }, { status: 201 });
  } catch (e) {
    if (e instanceof AuthError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
