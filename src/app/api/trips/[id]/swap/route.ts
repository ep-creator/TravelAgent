import { z } from "zod";
import { plannerModel } from "@/lib/agent/model";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { defaultTripStore } from "@/lib/trip/store";
import { opErrorResponse } from "@/lib/trip/engine/http";
import { rememberPlaces, runOps } from "@/lib/trip/engine/service";
import { tripVersion } from "@/lib/trip/schema";
import { suggestSwaps, SwapError } from "@/lib/trip/swap";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const Where = z.object({ day: z.number().int().min(1).max(14), index: z.number().int().min(0).max(20) });
const SuggestBody = Where.extend({ request: z.string().max(300).default("") });
// `baseVersion` é opcional: ausente, vale a versão atual (sem checagem de outra aba)
const ApplyBody = Where.extend({
  baseVersion: z.number().int().min(0).optional(),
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
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  const body = SuggestBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: msg(req).invalidRequest }, { status: 400 });

  try {
    const { options } = await suggestSwaps({ trip, ...body.data, model: plannerModel(auth.user?.id) });
    // guarda as opções no catálogo da viagem: aplicar depois só aceita lugares conhecidos
    await rememberPlaces({ store, tripId: id, places: options.map((o) => o.place) });
    return Response.json({ options });
  } catch (error) {
    if (error instanceof SwapError) return Response.json({ error: localizeError(error.message, localeFromRequest(req)) }, { status: 400 });
    console.error("[api/swap]", error);
    return Response.json({ error: msg(req).swapSearchFailed }, { status: 502 });
  }
}

/** Aplica a troca escolhida. */
export async function PUT(req: Request, ctx: RouteContext<"/api/trips/[id]/swap">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));
  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });
  const body = ApplyBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: msg(req).invalidRequest }, { status: 400 });
  const { baseVersion, ...swap } = body.data;
  try {
    const result = await runOps({
      store,
      tripId: id,
      baseVersion: baseVersion ?? tripVersion(trip),
      ops: [{ kind: "swapStop", ...swap }],
      source: "ui",
      ctx: { signal: req.signal },
    });
    return Response.json(result.trip);
  } catch (error) {
    return opErrorResponse(req, error, "swap");
  }
}
