import { z } from "zod";
import { plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { requireApiUser } from "@/lib/auth/session";
import { logScreenChange } from "@/lib/chat/screen-log";
import { clientKey, structuralLimiter, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { isUserError } from "@/lib/trip/engine/http";
import { LONG_OPS, MODEL_OPS, OPS_DEADLINE_MS, PublicTripOpSchema, STRUCTURAL_DEADLINE_MS, STRUCTURAL_OPS, type TripOp } from "@/lib/trip/engine/ops";
import { runOps, TripConflictError } from "@/lib/trip/engine/service";
import { ndjsonStream } from "@/lib/trip/ndjson";
import { tripStage, tripVersion } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

export const maxDuration = 800;

const BodySchema = z.object({ baseVersion: z.number().int().min(0), ops: z.array(PublicTripOpSchema).min(1).max(10) });

/** O que a rota aceita numa viagem que ainda não está pronta: nada que dependa dos dias ou do esqueleto aprovado. */
const DRAFT_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["renameTrip", "addRule", "removeRule", "addFact", "removeFact"]);


/** Aplica um lote de operações como uma única versão. Responde em NDJSON: progresso e, no fim, done ou error. */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/ops">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const key = clientKey(req, auth.user?.id);
  const limit = swapLimiter.check(key);
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const store = defaultTripStore();
  const trip = await store.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: msg(req).invalidOps }, { status: 400 });
  const { baseVersion, ops } = body.data;

  // checagem barata antes de abrir o fluxo; o `runOps` confere de novo sob a trava. Antes do estágio: uma tela velha
  // (a viagem virou rascunho em outra aba) recebe o conflito, recarrega e segue para a conversa
  const current = tripVersion(trip);
  if (current !== baseVersion) return Response.json({ error: msg(req).tripConflict, version: current }, { status: 409 });

  // rascunho (entrevista, esqueleto): sem dias, só o nome e as regras mudam pela tela; o resto segue na conversa
  if (tripStage(trip) !== "ready" && ops.some((op) => !DRAFT_OPS.has(op.kind))) {
    return Response.json({ error: msg(req).notReady }, { status: 400 });
  }

  // operação demorada (IA ou busca) segura a trava da viagem: uma por lote
  if (ops.filter((op) => LONG_OPS.has(op.kind)).length > 1) return Response.json({ error: msg(req).oneLongOp }, { status: 400 });

  // operação estrutural pode chamar a planejadora e gerar dias: conta também num limite próprio, mais apertado
  const structural = ops.some((op) => STRUCTURAL_OPS.has(op.kind));
  if (structural) {
    const heavy = structuralLimiter.check(key);
    if (!heavy.ok) return tooManyRequests(heavy.retryAfterS, localeFromRequest(req));
  }

  // só o refino e as operações estruturais usam IA; o resto do lote funciona sem a chave
  const needsModel = ops.some((op) => MODEL_OPS.has(op.kind));
  const deadlineMs = structural ? STRUCTURAL_DEADLINE_MS : OPS_DEADLINE_MS;
  if (needsModel && !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: msg(req).noApiKey }, { status: 500 });
  }

  const locale = localeFromRequest(req);
  const stream = ndjsonStream(
    async (send) => {
      try {
        const result = await runOps({
          store,
          tripId: id,
          baseVersion,
          ops,
          source: "ui",
          ctx: {
            ...(needsModel ? { model: plannerModel(auth.user?.id) } : {}),
            signal: AbortSignal.any([req.signal, AbortSignal.timeout(deadlineMs)]),
            onProgress: (e) => send({ type: "progress", ...e }),
          },
        });
        // a mudança da tela entra na conversa como uma linha de registro (só depois de gravada)
        await logScreenChange(id, result.trip.lang, { labels: result.changes.map((c) => c.label) });
        send({ type: "done", ...result });
      } catch (error) {
        if (error instanceof TripConflictError) {
          send({ type: "error", error: msg(req).tripConflict, conflict: true });
        } else if (isUserError(error)) {
          send({ type: "error", error: localizeError(error.message, locale) });
        } else {
          console.error("[api/ops]", error);
          send({ type: "error", error: friendlyModelError(error, locale) });
        }
      }
    },
    (error) => {
      console.error("[api/ops]", error);
      return friendlyModelError(error, locale);
    },
  );
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "private, no-cache, no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
