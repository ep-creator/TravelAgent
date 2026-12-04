import type { UIMessage } from "ai";
import { z } from "zod";
import { chatModel, plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { requireApiUser } from "@/lib/auth/session";
import { dropIncompleteToolCalls, userTextsOf } from "@/lib/chat/sanitize";
import { runAgent } from "@/lib/agent/run";
import { emptyProfile, TravelerProfileSchema } from "@/lib/profile";
import { TripFrameSchema, type TripFrame } from "@/lib/frame/schema";
import { chatLimiter, clientKey, tooManyRequests } from "@/lib/ratelimit";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

// proposeFrame tem prazo de 165 s (2,5 min para a planejadora + buscas); sobra para a conversa antes e depois
export const maxDuration = 240;
/** Limite por modelo na planejadora do esqueleto antes de trocar para a reserva, dentro dos 150 s totais. */
const FRAME_MODEL_TIMEOUT_MS = 120_000;

const MAX_MESSAGES = 40;
const MAX_TEXT = 2000;

const BodySchema = z.object({
  messages: z.array(z.custom<UIMessage>((m) => typeof m === "object" && m !== null)).min(1),
  profile: TravelerProfileSchema.optional(),
  // validado à parte: um frame inválido (versão antiga do cliente) é descartado, sem derrubar a conversa
  frame: z.unknown().optional(),
});

export async function POST(req: Request) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json(
      { error: msg(req).noApiKey },
      { status: 500 },
    );
  }

  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = chatLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: msg(req).badRequest }, { status: 400 });
  }

  const messages = parsed.data.messages.slice(-MAX_MESSAGES);
  const tooLong = messages.some((m) =>
    m.parts?.some((p) => p.type === "text" && p.text.length > MAX_TEXT),
  );
  if (tooLong) {
    return Response.json({ error: msg(req).messageTooLong }, { status: 413 });
  }

  let frame: TripFrame | undefined;
  if (parsed.data.frame !== undefined) {
    const f = TripFrameSchema.safeParse(parsed.data.frame);
    if (f.success) frame = f.data;
    else console.warn("[api/chat] frame inválido descartado");
  }

  const result = await runAgent({
    model: chatModel(auth.user?.id),
    planner: plannerModel(auth.user?.id, { modelTimeoutMs: FRAME_MODEL_TIMEOUT_MS }),
    messages: dropIncompleteToolCalls(messages),
    profile: parsed.data.profile ?? emptyProfile(),
    frame,
    // as falas saem das mensagens, sem depender do cliente
    userTexts: userTextsOf(messages),
    // Parar no cliente fecha o pedido: o modelo, a planejadora e as buscas param
    signal: req.signal,
    // o idioma da tela (botão PT/EN ou navegador): a agente responde nele
    locale: localeFromRequest(req),
  });

  return result.toUIMessageStreamResponse({
    // Atrás do Cloudflare Tunnel: sem compressão/buffer e com keep-alive (o Cloudflare corta após 100 s sem bytes)
    headers: { "cache-control": "private, no-cache, no-store, no-transform", "x-accel-buffering": "no" },
    keepAliveMs: 15_000,
    onError: (error) => {
      console.error("[api/chat]", error);
      return friendlyModelError(error, localeFromRequest(req));
    },
  });
}
