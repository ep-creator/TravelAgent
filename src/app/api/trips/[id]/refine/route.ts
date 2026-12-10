import { z } from "zod";
import { plannerModel } from "@/lib/agent/model";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { opErrorResponse } from "@/lib/trip/engine/http";
import { runOps } from "@/lib/trip/engine/service";
import { RefineRequestSchema } from "@/lib/trip/refine";
import { tripVersion } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

export const maxDuration = 90;

/** Prazo do ajuste sob a trava (abaixo do `maxDuration`). */
const REFINE_DEADLINE_MS = 85_000;

/** Refina um dia ou a viagem inteira com IA + busca de lugares reais. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/refine">) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: msg(req).noApiKey }, { status: 500 });
  }
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  // `baseVersion` é opcional: ausente, vale a versão atual (sem checagem de outra aba)
  const raw: unknown = await req.json().catch(() => null);
  const base = z.number().int().min(0).optional().safeParse(raw && typeof raw === "object" ? (raw as Record<string, unknown>).baseVersion : undefined);
  const body = RefineRequestSchema.safeParse(raw);
  if (!base.success || !body.success) return Response.json({ error: msg(req).invalidRefine }, { status: 400 });

  try {
    const { instruction } = body.data;
    const result = await runOps({
      store,
      tripId: id,
      baseVersion: base.data ?? tripVersion(trip),
      ops: [{ kind: "refineDays", instruction, ...(body.data.scope === "day" ? { day: body.data.day } : {}) }],
      source: "ui",
      ctx: { model: plannerModel(auth.user?.id), signal: AbortSignal.any([req.signal, AbortSignal.timeout(REFINE_DEADLINE_MS)]) },
    });
    return Response.json({ trip: result.trip, summary: result.summary ?? "" });
  } catch (error) {
    return opErrorResponse(req, error, "refine");
  }
}
