import { z } from "zod";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { opErrorResponse } from "@/lib/trip/engine/http";
import { NoHistoryError, undoTrip } from "@/lib/trip/engine/service";
import { defaultTripStore } from "@/lib/trip/store";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const BodySchema = z.object({ baseVersion: z.number().int().min(0) });

/** Desfaz a última alteração da viagem (restaura a versão anterior inteira). */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/undo">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: msg(req).invalidRequest }, { status: 400 });

  try {
    return Response.json(await undoTrip({ store, tripId: id, baseVersion: body.data.baseVersion }));
  } catch (error) {
    // a mensagem do motor vem no idioma da viagem; aqui vale o idioma do pedido
    if (error instanceof NoHistoryError) return Response.json({ error: msg(req).nothingToUndo }, { status: 400 });
    return opErrorResponse(req, error, "undo");
  }
}
