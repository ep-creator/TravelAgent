import { requireApiUser } from "@/lib/auth/session";
import { defaultChatStore } from "@/lib/chat/store";
import { localeFromRequest } from "@/lib/i18n/request";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { findOrCreateDraft } from "@/lib/trip/draft";
import { defaultTripStore } from "@/lib/trip/store";

/**
 * O rascunho de viagem (estágio entrevista, sem dias) onde a conversa começa, com a mesma regra do /chat: reaproveita
 * o intocado mais recente da pessoa (200) e só cria quando não há (201). Só criar conta no limite.
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const locale = localeFromRequest(req);

  const draft = await findOrCreateDraft({
    store: defaultTripStore(),
    chatStore: defaultChatStore(),
    ownerId: auth.user?.id,
    locale,
    limit: () => tripLimiter.check(clientKey(req, auth.user?.id)),
  });
  if (!draft.ok) return tooManyRequests(draft.retryAfterS, locale);
  return Response.json({ id: draft.trip.id }, { status: draft.reused ? 200 : 201, headers: { "cache-control": "no-store" } });
}
