import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { searchHotels } from "@/lib/trip/engine/hotels";
import { TripOpError } from "@/lib/trip/engine/ops";
import { defaultTripStore } from "@/lib/trip/store";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

export const maxDuration = 60;

/** Hotéis para uma base da viagem (só consulta; não altera a viagem). `q` troca o bairro por um texto livre. */
export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/hotels">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const trip = await defaultTripStore().get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const params = new URL(req.url).searchParams;
  const base = params.get("base")?.trim();
  const query = params.get("q")?.trim().slice(0, 120);
  if (!base) return Response.json({ error: msg(req).invalidRequest }, { status: 400 });

  try {
    const stays = await searchHotels(trip, { base, ...(query ? { query } : {}) }, { signal: req.signal });
    return Response.json({ stays });
  } catch (error) {
    if (error instanceof TripOpError) return Response.json({ error: localizeError(error.message, localeFromRequest(req)) }, { status: 400 });
    console.error("[api/hotels]", error);
    return Response.json({ error: msg(req).hotelsFailed }, { status: 502 });
  }
}
