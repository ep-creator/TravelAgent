import { AuthError, defaultAuthStore } from "@/lib/auth/db";
import { requireApiAdmin, verifySameOrigin } from "@/lib/auth/session";

export async function DELETE(req: Request, ctx: RouteContext<"/api/auth/invites/[id]">) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;
  if (!verifySameOrigin(req)) return Response.json({ error: "Origem inválida." }, { status: 403 });

  const { id } = await ctx.params;
  const kind = new URL(req.url).searchParams.get("kind");
  const store = defaultAuthStore();

  try {
    if (kind === "user") {
      if (auth.user && auth.user.id === id) {
        return Response.json({ error: "Você não pode remover a própria conta." }, { status: 400 });
      }
      const ok = store.deleteUser(id);
      if (!ok) return Response.json({ error: "Usuário não encontrado." }, { status: 404 });
      return Response.json({ ok: true });
    }

    const ok = store.revokeInvite(id);
    if (!ok) return Response.json({ error: "Convite não encontrado." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof AuthError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
