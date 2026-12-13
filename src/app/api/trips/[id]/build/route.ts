import { plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { requireApiUser } from "@/lib/auth/session";
import { userTextsOf } from "@/lib/chat/sanitize";
import { defaultChatStore } from "@/lib/chat/store";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { frameRequired } from "@/lib/trip/body";
import { buildTrip, TripInputError } from "@/lib/trip/build/build";
import { isUserError } from "@/lib/trip/engine/http";
import { runOps, TripConflictError } from "@/lib/trip/engine/service";
import { ndjsonStream } from "@/lib/trip/ndjson";
import { tripStage, tripVersion } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

export const maxDuration = 120;

/** Viagens com montagem em andamento neste processo (o app roda num só): uma por viagem. */
const building = new Set<string>();

/**
 * Monta o roteiro do rascunho com esqueleto aprovado e o grava na mesma viagem (operação `setDays`: versão +1,
 * estágio pronto). Usa o perfil e o esqueleto guardados e as falas do viajante da conversa guardada.
 * Responde em NDJSON: eventos de progresso e, no fim, {type:"done", id, trip} ou {type:"error", message}.
 * Uma montagem por viagem: outra em andamento → 409.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/build">) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: msg(req).noApiKey }, { status: 500 });
  }
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const locale = localeFromRequest(req);

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  // só um rascunho com esqueleto aprovado vira roteiro (uma viagem pronta não é montada de novo)
  const frame = trip.frame;
  if (tripStage(trip) !== "frame" || frame?.status !== "approved") {
    return Response.json({ error: frameRequired(locale) }, { status: 400 });
  }

  // outra aba (ou um recarregar) já está montando esta viagem: sem segunda montagem e sem gastar o limite
  if (building.has(id)) return Response.json({ error: msg(req).alreadyBuilding }, { status: 409 });

  const limit = tripLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, locale);

  // a versão lida agora: se a viagem mudar durante a montagem (outra aba, a conversa), o `runOps` recusa
  const baseVersion = tripVersion(trip);
  // a trava vale do início do fluxo até o fim (pronto, erro ou conflito); o fluxo começa a rodar já aqui
  building.add(id);
  const stream = ndjsonStream(
    async (send) => {
      try {
        const userTexts = userTextsOf(await defaultChatStore().get(id));
        const built = await buildTrip({
          profile: trip.profile,
          userTexts,
          frame,
          model: plannerModel(auth.user?.id),
          onProgress: (e) => send({ type: "progress", ...e }),
        });
        try {
          // sem o sinal do pedido: a montagem termina e grava mesmo se a aba fechar no meio
          const result = await runOps({
            store,
            tripId: id,
            baseVersion,
            ops: [
              {
                kind: "setDays",
                days: built.days,
                places: built.places,
                overview: built.overview,
                climate: built.climate,
                ...(built.costs ? { costs: built.costs } : {}),
                ...(built.title ? { title: built.title } : {}),
                ...(built.coverImage ? { coverImage: built.coverImage } : {}),
                // o idioma em que os dias foram escritos (o do esqueleto), não o da tela em que o rascunho nasceu
                lang: built.lang ?? "pt",
              },
            ],
            source: "ui",
            ctx: {},
          });
          send({ type: "done", id, trip: result.trip });
        } catch (error) {
          if (!(error instanceof TripConflictError)) throw error;
          // a viagem mudou durante a montagem; se já está pronta (outra montagem terminou antes), vale ela
          const now = await store.get(id);
          if (now && tripStage(now) === "ready") send({ type: "done", id, trip: now });
          else send({ type: "error", message: msg(req).buildConflict });
        }
      } finally {
        building.delete(id);
      }
    },
    (error) => {
      if (error instanceof TripInputError || isUserError(error)) return localizeError(error.message, locale);
      console.error("[api/trips/build]", error);
      return friendlyModelError(error, locale);
    },
  );
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      // no-transform: o Cloudflare não comprime nem segura o stream; X-Accel-Buffering para proxies no caminho
      "cache-control": "private, no-cache, no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
