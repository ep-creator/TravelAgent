import type { UIMessage } from "ai";
import { isLogMessage } from "./log";
import { MAX_USER_TEXT_CHARS, MAX_USER_TEXTS } from "@/lib/trip/body";

/**
 * Prazo da busca de lugares na conversa. Passado disso a ferramenta devolve o que tiver (ou erro),
 * em vez de deixar a chamada pendurada.
 */
export const CHAT_PLACES_DEADLINE_MS = 15_000;

const FINAL_STATES = new Set(["output-available", "output-error"]);

/**
 * Tira do histórico as chamadas de ferramenta que ficaram sem resultado (resposta cortada no meio).
 * O AI SDK recusa o histórico inteiro com AI_MissingToolResultsError se sobrar uma — e aí toda
 * mensagem seguinte falha. Mensagem do assistente que fica sem partes some junto.
 */
export function dropIncompleteToolCalls<T extends UIMessage>(messages: T[]): T[] {
  const out: T[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") {
      out.push(m);
      continue;
    }
    const parts = m.parts.filter((p) => {
      if (!p.type.startsWith("tool-") && p.type !== "dynamic-tool") return true;
      return FINAL_STATES.has((p as { state?: string }).state ?? "");
    });
    if (parts.length === 0) continue;
    out.push(parts.length === m.parts.length ? m : { ...m, parts });
  }
  return out;
}

/** As falas do viajante (partes de texto das mensagens do usuário), cortadas como em /api/trips. Linhas de registro da tela não são falas. */
export function userTextsOf(messages: UIMessage[]): string[] {
  return messages
    .filter((m) => m.role === "user" && !isLogMessage(m))
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))
    .slice(-MAX_USER_TEXTS)
    .map((t) => t.slice(0, MAX_USER_TEXT_CHARS));
}
