import { plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { clientKey, tooManyRequests, tripLimiter } from "@/lib/ratelimit";
import { TripBodySchema } from "@/lib/trip/body";
import { FRAME_REQUIRED } from "@/lib/trip/body";
import { buildTrip, TripInputError } from "@/lib/trip/build";
import { ndjsonStream } from "@/lib/trip/ndjson";
import { defaultTripStore } from "@/lib/trip/store";

export const maxDuration = 120;

/** Lista resumos das viagens salvas localmente, da mais recente para a mais antiga. */
export async function GET() {
  const trips = await defaultTripStore().list(12);
  return Response.json({ trips }, { headers: { "cache-control": "no-store" } });
}

/** Monta e salva uma viagem. Responde em NDJSON: eventos de progresso e, no fim, {type:"done", id}. */
export async function POST(req: Request) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: "Falta GOOGLE_GENERATIVE_AI_API_KEY no .env.local." }, { status: 500 });
  }
  const limit = tripLimiter.check(clientKey(req));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);

  const parsed = TripBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Perfil inválido." }, { status: 400 });
  const frame = parsed.data.frame;
  if (frame?.status !== "approved") return Response.json({ error: FRAME_REQUIRED }, { status: 400 });

  const store = defaultTripStore();
  const stream = ndjsonStream(
    async (send) => {
      const trip = await buildTrip({
        profile: parsed.data.profile,
        userTexts: parsed.data.userTexts,
        frame,
        model: plannerModel(),
        onProgress: (e) => send({ type: "progress", ...e }),
      });
      await store.save(trip);
      send({ type: "done", id: trip.id });
    },
    (error) => {
      console.error("[api/trips]", error);
      if (error instanceof TripInputError) return error.message;
      return friendlyModelError(error);
    },
  );
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
