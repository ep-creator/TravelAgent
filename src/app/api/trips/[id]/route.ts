import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { applyTripEdit, TripEditError, TripEditSchema } from "@/lib/trip/edit";
import { defaultTripStore } from "@/lib/trip/store";

export async function GET(_req: Request, ctx: RouteContext<"/api/trips/[id]">) {
  const { id } = await ctx.params;
  const trip = await defaultTripStore().get(id);
  if (!trip) return Response.json({ error: "Viagem não encontrada." }, { status: 404 });
  return Response.json(trip);
}

/** Aplica uma edição direta no roteiro (mover, editar, adicionar, remover, trocar dias ou desfazer). */
export async function PATCH(req: Request, ctx: RouteContext<"/api/trips/[id]">) {
  const limit = swapLimiter.check(clientKey(req));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS);
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip) return Response.json({ error: "Viagem não encontrada." }, { status: 404 });

  const body = TripEditSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Edição inválida." }, { status: 400 });

  try {
    const next = applyTripEdit(trip, body.data);
    await store.save(next);
    return Response.json(next);
  } catch (error) {
    if (error instanceof TripEditError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
