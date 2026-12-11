import { createIdGenerator, generateId, type UIMessage } from "ai";
import { z } from "zod";
import { chatModel, plannerModel } from "@/lib/agent/model";
import { friendlyModelError } from "@/lib/agent/fallback";
import { runAgent } from "@/lib/agent/run";
import { requireApiUser } from "@/lib/auth/session";
import { isLogMessage } from "@/lib/chat/log";
import { dropIncompleteToolCalls, reviewForModel, userTextsOf } from "@/lib/chat/sanitize";
import { defaultChatStore } from "@/lib/chat/store";
import { chatLimiter, clientKey, structuralLimiter, swapLimiter, tooManyRequests } from "@/lib/ratelimit";
import { canEditTrip } from "@/lib/trip/access";
import { defaultTripStore } from "@/lib/trip/store";
import { msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

// como a rota /ops: uma mudança estrutural pelo applyTripOps tem até 780 s (STRUCTURAL_DEADLINE_MS); proposeFrame, 165 s
export const maxDuration = 800;
/** Limite por modelo na planejadora do esqueleto antes de trocar para a reserva, dentro dos 150 s totais. */
const FRAME_MODEL_TIMEOUT_MS = 120_000;

/** Quantas mensagens do histórico (a nova inclusa) vão ao modelo. */
const MAX_MODEL_MESSAGES = 40;
const MAX_TEXT = 2000;
/** Partes aceitas na mensagem nova (o `useChat` manda uma de texto). */
const MAX_PARTS = 20;

/**
 * A janela do histórico que vai ao modelo: as últimas `MAX_MODEL_MESSAGES`, começando numa fala do viajante.
 * A conversa guardada termina na agente, então o corte cairia numa resposta dela — que pode abrir com chamada
 * de ferramenta, e o Gemini recusa (400) histórico que começa assim.
 */
function modelWindow(history: UIMessage[]): UIMessage[] {
  const recent = history.slice(-MAX_MODEL_MESSAGES);
  // linha de registro da tela é `user` no papel, mas não abre a janela: só uma fala do viajante serve
  const firstUser = recent.findIndex((m) => m.role === "user" && !isLogMessage(m));
  // a mensagem da revisão vai só como o resumo curto (os achados estão no bloco de dados do prompt)
  return reviewForModel(dropIncompleteToolCalls(firstUser < 0 ? recent : recent.slice(firstUser)));
}

/** Só a mensagem nova; qualquer outro campo do corpo (histórico, perfil, esqueleto) é ignorado. */
const BodySchema = z.object({
  message: z.object({
    id: z.string().min(1).max(100),
    role: z.literal("user"),
    parts: z.array(z.unknown()).max(MAX_PARTS),
  }),
});
const TextPartSchema = z.object({ type: z.literal("text"), text: z.string() });

const newMessageId = createIdGenerator({ prefix: "msg", size: 16 });

/** A conversa guardada da viagem (lista vazia quando ainda não há, como nas viagens antigas). */
export async function GET(req: Request, ctx: RouteContext<"/api/trips/[id]/chat">) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const trip = await defaultTripStore().get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const messages = await defaultChatStore().get(id);
  return Response.json({ messages }, { headers: { "cache-control": "private, no-store" } });
}

/**
 * Uma mensagem nova na conversa da viagem. O servidor monta o histórico (o cliente manda só a mensagem nova),
 * roda a agente sobre a viagem guardada e, ao fim da resposta, grava a pergunta e a resposta na conversa.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/chat">) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: msg(req).noApiKey }, { status: 500 });
  }

  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const limit = chatLimiter.check(clientKey(req, auth.user?.id));
  if (!limit.ok) return tooManyRequests(limit.retryAfterS, localeFromRequest(req));

  const { id } = await ctx.params;
  const tripStore = defaultTripStore();
  const trip = await tripStore.get(id);
  if (!trip || !canEditTrip(trip, auth.user)) return Response.json({ error: msg(req).tripNotFound }, { status: 404 });

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: msg(req).badRequest }, { status: 400 });

  // da mensagem nova só o texto vale: partes de ferramenta, arquivos e metadados vindos do cliente caem aqui
  const texts = parsed.data.message.parts.flatMap((p) => {
    const t = TextPartSchema.safeParse(p);
    return t.success ? [t.data.text] : [];
  });
  if (texts.reduce((n, t) => n + t.length, 0) > MAX_TEXT) {
    return Response.json({ error: msg(req).messageTooLong }, { status: 413 });
  }
  if (!texts.some((t) => t.trim() !== "")) return Response.json({ error: msg(req).badRequest }, { status: 400 });

  const chatStore = defaultChatStore();
  const stored = await chatStore.get(id);
  // id repetido (reenvio) viraria duas mensagens com a mesma chave na tela: ganha um novo
  const clientId = parsed.data.message.id;
  const message: UIMessage = {
    id: stored.some((m) => m.id === clientId) ? generateId() : clientId,
    role: "user",
    parts: texts.map((text) => ({ type: "text" as const, text })),
  };
  const history = [...stored, message];
  const locale = localeFromRequest(req);

  const result = await runAgent({
    model: chatModel(auth.user?.id),
    planner: plannerModel(auth.user?.id, { modelTimeoutMs: FRAME_MODEL_TIMEOUT_MS }),
    trip,
    tripStore,
    messages: modelWindow(history),
    // as falas de toda a conversa guardada, para a planejadora do esqueleto
    userTexts: userTextsOf(history),
    // Parar no cliente fecha o pedido: o modelo, a planejadora e as buscas param
    signal: req.signal,
    // o idioma da tela (botão PT/EN ou navegador): a agente responde nele
    locale,
    // mudança estrutural pela conversa conta no mesmo limite da rota /ops
    limitStructural: () => structuralLimiter.check(clientKey(req, auth.user?.id)),
    // operação demorada e busca de hotéis pela conversa contam no limite pago da rota /ops (mesma chave)
    limitLong: () => swapLimiter.check(clientKey(req, auth.user?.id)),
  });

  return result.toUIMessageStreamResponse({
    // com o histórico original, o SDK trata a resposta como mensagem nova com id do servidor
    originalMessages: history,
    generateMessageId: newMessageId,
    // Fim da resposta, inclusive cortada (Parar, cliente desconectado, erro do modelo): grava a pergunta e o que a
    // agente chegou a dizer. Sem nada dito (o modelo falhou ou parou antes), não grava nada: a mensagem continua
    // no cliente para tentar de novo, sem ficar duplicada na conversa.
    // As chamadas de ferramenta sem resultado ficam guardadas e saem do histórico do modelo (dropIncompleteToolCalls).
    onEnd: async ({ responseMessage }) => {
      if (!responseMessage.parts.some((p) => p.type !== "step-start")) return;
      try {
        await chatStore.append(id, [message, responseMessage]);
      } catch (error) {
        console.error("[api/trips/chat] conversa não gravada", error);
      }
    },
    // Atrás do Cloudflare Tunnel: sem compressão/buffer e com keep-alive (o Cloudflare corta após 100 s sem bytes)
    headers: { "cache-control": "private, no-cache, no-store, no-transform", "x-accel-buffering": "no" },
    keepAliveMs: 15_000,
    onError: (error) => {
      console.error("[api/trips/chat]", error);
      return friendlyModelError(error, locale);
    },
  });
}
