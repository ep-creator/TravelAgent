import { createIdGenerator } from "ai";
import { localeOrDefault } from "@/lib/i18n/locale";
import { reviewMessage, type ReviewChatMeta } from "@/lib/review/chat";
import { REVIEW_CHAT_TEXT } from "@/lib/review/chat.text";
import { defaultChatStore } from "./store";
import { logLineText, logMessage } from "./log";

const newLogId = createIdGenerator({ prefix: "log", size: 16 });
const newReviewId = createIdGenerator({ prefix: "rev", size: 16 });

/**
 * Registra na conversa da viagem uma mudança feita pelos botões da tela. Só se chama depois de a mudança ter sido
 * gravada: uma falha ao registrar nunca desfaz nem derruba a mudança (vira só um aviso no log do servidor). Sem rótulo, não grava.
 */
export async function logScreenChange(tripId: string, lang: unknown, o: { labels: string[] } | { undone: string }): Promise<void> {
  // mudança sem rótulo não diz nada à agente: sem linha (o desfazer sempre diz "desfeito")
  if ("labels" in o && !o.labels.some((l) => l.trim() !== "")) return;
  try {
    await defaultChatStore().append(tripId, [logMessage(newLogId(), logLineText(lang, o))]);
  } catch (error) {
    console.error("[chat/log] registro não gravado", error);
  }
}

/**
 * Deixa na conversa a mensagem da revisão (pelo mesmo caminho das linhas de registro: mesma gravação, mesmo teto de
 * mensagens): o resumo curto no idioma da viagem e os achados nos metadados. `counts`: perguntas e avisos abertos.
 * Como no registro, uma falha ao gravar só vira aviso no log do servidor.
 */
export async function logReview(tripId: string, lang: unknown, meta: ReviewChatMeta, counts: { ask: number; warn: number }): Promise<void> {
  const text = REVIEW_CHAT_TEXT[localeOrDefault(lang)].summary({ ...counts, applied: meta.applied ?? [] });
  try {
    await defaultChatStore().append(tripId, [reviewMessage(newReviewId(), text, meta)]);
  } catch (error) {
    console.error("[chat/log] revisão não gravada na conversa", error);
  }
}
