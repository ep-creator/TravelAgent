import { z } from "zod";
import { getCurrentUser, isAuthEnabled, requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip, canReadTrip } from "@/lib/trip/access";
import { TripEditSchema } from "@/lib/trip/edit";
import { opErrorResponse } from "@/lib/trip/engine/http";
import { runOps } from "@/lib/trip/engine/service";
import { tripVersion } from "@/lib/trip/schema";
import { defaultTripStore, withTripLock } from "@/lib/trip/store";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
  const { id } = await ctx.params;
  const trip = await defaultTripStore().get(id);
  if (!trip) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const user = await getCurrentUser(req);
  const share = new URL(req.url).searchParams.get("share");
  if (!canReadTrip(trip, user, share)) {
    if (isAuthEnabled() && !user) return Response.json({ error: msg(req).loginRequired }, { status: 401 });
    return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  }
  if (!canEditTrip(trip, user)) {
    // Nunca vaza token de compartilhamento para visitante
    const rest = { ...trip };
    delete rest.shareToken;
    return Response.json(rest);
  }
  return Response.json(trip);
}

/** Aplica uma edição direta no roteiro (mover, editar, adicionar, remover, trocar dias ou desfazer). */
export async function PATCH(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  // `baseVersion` é opcional: ausente, vale a versão atual (sem checagem de outra aba)
  const raw: unknown = await req.json().catch(() => null);
  const { baseVersion, ...edit } = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : ({} as Record<string, unknown>);
  const base = z.number().int().min(0).optional().safeParse(baseVersion);
  const body = TripEditSchema.safeParse(edit);
  if (!base.success || !body.success) return Response.json({ error: msg(req).invalidEdit }, { status: 400 });

  try {
    const result = await runOps({
      store,
      tripId: id,
      baseVersion: base.data ?? tripVersion(trip),
      ops: [body.data],
      source: "ui",
      ctx: { signal: req.signal },
    });
    return Response.json(result.trip);
  } catch (error) {
    return opErrorResponse(req, error, "trips/patch");
  }
}

/** Duplica uma viagem salva (atribui novo id e título "... (cópia)"). */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "duplicate") {
    return Response.json({ error: msg(req).invalidAction }, { status: 400 });
  }
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const orig = await store.get(id);
  if (!orig || !canEditTrip(orig, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  const copy = await store.duplicate(id, auth.user?.id);
  if (!copy) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  return Response.json(copy, { status: 201 });
}

/** Exclui definitivamente uma viagem salva. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const orig = await store.get(id);
  if (!orig || !canEditTrip(orig, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  // sob a trava: uma operação em curso termina antes, e o `save` dela não ressuscita a viagem
  const ok = await withTripLock(id, () => store.remove(id));
  if (!ok) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  return Response.json({ ok: true });
}
