import { requireApiUser } from "@/lib/auth/session";
import { localeFromRequest } from "@/lib/i18n/request";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { createDraft } from "@/lib/trip/draft";
import { defaultTripStore } from "@/lib/trip/store";

/** Cria um rascunho de viagem (estágio entrevista, sem dias): a conversa começa daqui. */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const locale = localeFromRequest(req);
  const limit = tripLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, locale);

  const trip = await createDraft(defaultTripStore(), { ownerId: auth.user?.id, locale });
  return Response.json({ id: trip.id }, { status: 201, headers: { "cache-control": "no-store" } });
}
