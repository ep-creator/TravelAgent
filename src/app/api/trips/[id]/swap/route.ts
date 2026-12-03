import { z } from "zod";
import { plannerModel } from "@/lib/agent/model";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { defaultTripStore } from "@/lib/trip/store";
import { applySwap, suggestSwaps, SwapError } from "@/lib/trip/swap";

const Where = z.object({ day: z.number().int().min(1).max(14), index: z.number().int().min(0).max(20) });
const SuggestBody = Where.extend({ request: z.string().max(300).default("") });
const ApplyBody = Where.extend({
  placeId: z.string().max(80),
  why: z.string().max(400).default(""),
  tip: z.string().max(300).optional(),
  durationMin: z.number().int().min(10).max(480).optional(),
});

/** Sugere até 3 lugares reais para trocar uma atividade. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/swap">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: "Viagem não encontrada." }, { status: 404 });
  const body = SuggestBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });

  try {
    const { options } = await suggestSwaps({ trip, ...body.data, model: plannerModel(auth.user?.id) });
    // guarda as opções no catálogo da viagem: aplicar depois só aceita lugares conhecidos
    const known = new Set(trip.places.map((p) => p.id));
    const added = options.map((o) => o.place).filter((p) => !known.has(p.id));
    if (added.length) await store.save({ ...trip, places: [...trip.places, ...added] });
    return Response.json({ options });
  } catch (error) {
    if (error instanceof SwapError) return Response.json({ error: error.message }, { status: 400 });
    console.error("[api/swap]", error);
    return Response.json({ error: "Não consegui buscar alternativas agora. Tente de novo." }, { status: 502 });
  }
}

/** Aplica a troca escolhida. */
export async function PUT(req: Request, ctx: RouteContext<"/api/trips/[id]/swap">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: "Viagem não encontrada." }, { status: 404 });
  const body = ApplyBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const place = trip.places.find((p) => p.id === body.data.placeId);
  if (!place) return Response.json({ error: "Esse lugar não está entre as opções." }, { status: 400 });
  try {
    const next = applySwap(trip, body.data.day, body.data.index, place, body.data.why, {
      ...(body.data.tip ? { tip: body.data.tip } : {}),
      ...(body.data.durationMin !== undefined ? { durationMin: body.data.durationMin } : {}),
    });
    await store.save(next);
    return Response.json(next);
  } catch (error) {
    if (error instanceof SwapError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
