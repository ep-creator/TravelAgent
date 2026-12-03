import { plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { RefineError, RefineRequestSchema, refineTrip } from "@/lib/trip/refine";
import { defaultTripStore } from "@/lib/trip/store";

export const maxDuration = 90;

/** Refina um dia ou a viagem inteira com IA + busca de lugares reais. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/refine">) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: "Falta GOOGLE_GENERATIVE_AI_API_KEY no .env.local." }, { status: 500 });
  }
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: "Viagem não encontrada." }, { status: 404 });

  const body = RefineRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Pedido de ajuste inválido." }, { status: 400 });

  try {
    const result = await refineTrip({ trip, request: body.data, model: plannerModel(auth.user?.id) });
    await store.save(result.trip);
    return Response.json(result);
  } catch (error) {
    if (error instanceof RefineError) return Response.json({ error: error.message }, { status: 400 });
    console.error("[api/refine]", error);
    return Response.json({ error: friendlyModelError(error) }, { status: 502 });
  }
}
