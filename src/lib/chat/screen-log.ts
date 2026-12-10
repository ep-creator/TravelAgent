import { createIdGenerator } from "ai";
import { defaultChatStore } from "./store";
import { logLineText, logMessage } from "./log";

const newLogId = createIdGenerator({ prefix: "log", size: 16 });

/**
 * Registra na conversa da viagem uma mudança feita pelos botões da tela. Só se chama depois de a mudança ter sido
 * gravada: uma falha ao registrar nunca desfaz nem derruba a mudança (vira só um aviso no log do servidor).
 */
export async function logScreenChange(tripId: string, lang: unknown, o: { labels: string[] } | { undone: string }): Promise<void> {
  try {
    await defaultChatStore().append(tripId, [logMessage(newLogId(), logLineText(lang, o))]);
  } catch (error) {
    console.error("[chat/log] registro não gravado", error);
  }
}
