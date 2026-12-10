import { z } from "zod";
import { requireApiUser } from "@/lib/auth/session";
import { clientKey, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { opErrorResponse } from "@/lib/trip/engine/http";
import { defaultTripStore } from "@/lib/trip/store";
import { dismissFinding } from "@/lib/review/service";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const BodySchema = z.object({ id: z.string().min(1).max(120) });

/** Dispensa um achado da revisão: ele não volta nas próximas revisões. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/review/dismiss">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = swapLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: msg(req).invalidRequest }, { status: 400 });

  try {
    await dismissFinding({ store, tripId: id, id: body.data.id });
    return Response.json({ ok: true });
  } catch (error) {
    return opErrorResponse(req, error, "review/dismiss");
  }
}
