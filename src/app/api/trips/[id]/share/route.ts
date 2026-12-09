import { z } from "zod";
import { randomToken } from "@/lib/auth/password";
import { requireApiUser, verifySameOrigin } from "@/lib/auth/session";
import { swapLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { updateTripMeta } from "@/lib/trip/engine/service";
import { defaultTripStore } from "@/lib/trip/store";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const BodySchema = z.object({ enabled: z.boolean() });

/** Ativa ou revoga o link público de somente leitura de uma viagem. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/share">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  if (!verifySameOrigin(req)) return Response.json({ error: msg(req).badOrigin }, { status: 403 });

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  if (!canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: msg(req).invalidRequest }, { status: 400 });

  const shareToken = body.data.enabled ? (trip.shareToken ?? randomToken(18)) : null;
  await updateTripMeta({ store, tripId: id, patch: { shareToken } });
  return Response.json({ shareToken });
}
