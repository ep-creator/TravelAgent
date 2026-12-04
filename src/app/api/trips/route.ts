import { plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { TripBodySchema } from "@/lib/trip/body";
import { frameRequired } from "@/lib/trip/body";
import { localeFromRequest } from "@/lib/i18n/request";
import { buildTrip, TripInputError } from "@/lib/trip/build";
import { ndjsonStream } from "@/lib/trip/ndjson";
import { defaultTripStore } from "@/lib/trip/store";
import { localizeError, msg } from "@/lib/i18n/api";

export const maxDuration = 120;

/** Lista resumos das viagens do usuário autenticado, da mais recente para a mais antiga. */
export async function GET(req?: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const trips = await defaultTripStore().list(
    50,
    { ...(auth.user ? { ownerId: auth.user.id, includeUnowned: auth.user.role === "admin" } : {}), ...(req ? { locale: localeFromRequest(req) } : {}) },
  );
  return Response.json({ trips }, { headers: { "cache-control": "no-store" } });
}

/** Monta e salva uma viagem. Responde em NDJSON: eventos de progresso e, no fim, {type:"done", id}. */
export async function POST(req: Request) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: msg(req).noApiKey }, { status: 500 });
  }
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const limit = tripLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const parsed = TripBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: msg(req).invalidProfile }, { status: 400 });
  const frame = parsed.data.frame;
  if (frame?.status !== "approved") {
    return Response.json({ error: frameRequired(localeFromRequest(req)) }, { status: 400 });
  }

  const store = defaultTripStore();
  const stream = ndjsonStream(
    async (send) => {
      const trip = await buildTrip({
        profile: parsed.data.profile,
        userTexts: parsed.data.userTexts,
        frame,
        model: plannerModel(auth.user?.id),
        onProgress: (e) => send({ type: "progress", ...e }),
      });
      await store.save({ ...trip, ...(auth.user ? { ownerId: auth.user.id } : {}) });
      send({ type: "done", id: trip.id });
    },
    (error) => {
      console.error("[api/trips]", error);
      if (error instanceof TripInputError) return localizeError(error.message, localeFromRequest(req));
      return friendlyModelError(error, localeFromRequest(req));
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
