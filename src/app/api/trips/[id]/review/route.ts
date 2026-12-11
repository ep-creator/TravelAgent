import { plannerModel } from "@/lib/agent/model";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { opErrorResponse } from "@/lib/trip/engine/http";
import { tripStage } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";
import { chatAnswers, closedFindings, ignoredIds, resolvedIds, ReviewBusyError, ReviewCapError, reviewTrip, storedFindings } from "@/lib/review/service";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";
import { localeOrDefault } from "@/lib/i18n/locale";

export const maxDuration = 300;

/** Prazo da revisão (pesquisa na web + estrutura + lote). */
const REVIEW_DEADLINE_MS = 280_000;

/** Os achados guardados da última revisão e o que ela corrigiu sozinha (vazio para viagem antiga, nunca revisada). */
export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/review">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const trip = await defaultTripStore().get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  const r = trip.review;
  return Response.json({
    findings: storedFindings(trip),
    at: r?.at || null,
    version: r?.version ?? null,
    // o que a última revisão corrigiu sozinha (também a rodada em segundo plano): a tela mostra e oferece desfazer
    applied: r?.applied ?? [],
    appliedVersion: r?.appliedVersion ?? null,
    // os fechados: resolvidos (aplicados, entendidos, corrigidos sozinhos) e ignorados; um id citado na conversa que não
    // está em nenhum (nem aberto) ficou de fora da última revisão
    resolved: resolvedIds(r),
    ignored: ignoredIds(r),
    // os fechados ainda guardados (a tela os mostra com "Reabrir") e a resposta citada nos fechados pela conversa
    closed: closedFindings(trip),
    answers: chatAnswers(r),
  });
}

/** Roda a revisão do viajante experiente: aplica o que é seguro (`auto`) e devolve os achados e o que foi aplicado. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/review">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  if (tripStage(trip) !== "ready") return Response.json({ error: msg(req).notReady }, { status: 400 });
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) return Response.json({ error: msg(req).noApiKey }, { status: 500 });

  const limit = tripLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  try {
    const result = await reviewTrip({
      store,
      tripId: id,
      model: plannerModel(auth.user?.id),
      // a revisão sai no idioma da viagem (o mesmo dos textos dos dias e dos rótulos das correções)
      locale: localeOrDefault(trip.lang),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(REVIEW_DEADLINE_MS)]),
    });
    return Response.json(result);
  } catch (error) {
    if (error instanceof ReviewCapError) return Response.json({ error: msg(req).reviewCap }, { status: 429 });
    if (error instanceof ReviewBusyError) return Response.json({ error: msg(req).reviewBusy }, { status: 409 });
    return opErrorResponse(req, error, "review");
  }
}
