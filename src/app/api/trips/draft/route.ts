import { requireApiUser } from "@/lib/auth/session";
import { localeFromRequest } from "@/lib/i18n/request";
import { emptyProfile } from "@/lib/profile";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { defaultTripStore, newTripId } from "@/lib/trip/store";
import type { Trip } from "@/lib/trip/schema";

/** Cria um rascunho de viagem (estágio entrevista, sem dias): a conversa começa daqui. */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const locale = localeFromRequest(req);
  const limit = tripLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, locale);

  const trip: Trip = {
    id: newTripId(),
    stage: "interview",
    profile: emptyProfile(),
    days: [],
    places: [],
    climate: null,
    overview: { why: "", neighborhoods: [], checklist: [] },
    createdAt: new Date().toISOString(),
    version: 0,
    ...(auth.user ? { ownerId: auth.user.id } : {}),
    ...(locale === "en" ? { lang: "en" as const } : {}),
  };
  await defaultTripStore().save(trip);
  return Response.json({ id: trip.id }, { status: 201, headers: { "cache-control": "no-store" } });
}
