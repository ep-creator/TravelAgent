import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { PlaceSearchQuerySchema, searchTripPlaces } from "@/lib/trip/build/search-places";
import { defaultTripStore } from "@/lib/trip/store";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

/** Busca lugares reais perto da base do dia para adicionar como nova parada no roteiro. */
export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/places">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const trip = await defaultTripStore().get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const url = new URL(req.url);
  const parsed = PlaceSearchQuerySchema.safeParse({
    q: url.searchParams.get("q") ?? "",
    day: url.searchParams.get("day") || undefined,
    kind: url.searchParams.get("kind") || undefined,
  });
  if (!parsed.success) {
    return Response.json({ error: msg(req).queryTooShort }, { status: 400 });
  }

  const places = await searchTripPlaces({
    trip,
    query: parsed.data.q,
    day: parsed.data.day,
    kind: parsed.data.kind,
  });
  return Response.json({ places });
}
