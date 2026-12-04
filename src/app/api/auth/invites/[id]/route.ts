import { AuthError, defaultAuthStore } from "@/lib/auth/db";
import { requireApiAdmin, verifySameOrigin } from "@/lib/auth/session";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

export async function DELETE(req: Request, ctx: RouteContext<"/api/auth/invites/[id]">) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;
  if (!verifySameOrigin(req)) return Response.json({ error: msg(req).badOrigin }, { status: 403 });

  const { id } = await ctx.params;
  const kind = new URL(req.url).searchParams.get("kind");
  const store = defaultAuthStore();

  try {
    if (kind === "user") {
      if (auth.user && auth.user.id === id) {
        return Response.json({ error: msg(req).cannotRemoveSelf }, { status: 400 });
      }
      const ok = store.deleteUser(id);
      if (!ok) return Response.json({ error: msg(req).userNotFound }, { status: 404 });
      return Response.json({ ok: true });
    }

    const ok = store.revokeInvite(id);
    if (!ok) return Response.json({ error: msg(req).inviteNotFound }, { status: 404 });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof AuthError) return Response.json({ error: localizeError(e.message, localeFromRequest(req)) }, { status: e.status });
    throw e;
  }
}
