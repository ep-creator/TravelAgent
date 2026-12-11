import type { UIMessage } from "ai";
import { isLogMessage } from "./log";
import { isReviewMessage } from "@/lib/review/chat";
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

/** Tamanho máximo do resumo da revisão que vai ao modelo. */
const MAX_REVIEW_TEXT = 1500;

/**
 * A mensagem da revisão vai ao modelo só como o texto curto de resumo (contagens e o que foi corrigido sozinho), sem
 * metadados nem outras partes: o conteúdo dos cartões (mensagens e fontes vindas da web) nunca chega como fala da
 * conversa; os achados já vão no bloco de dados do prompt. Para o prompt nunca ter duas falas seguidas da agente, o
 * resumo entra no fim da mensagem da agente logo antes; sem ela, no começo da logo depois; sem nenhuma, fica sozinho.
 */
export function reviewForModel<T extends UIMessage>(messages: T[]): T[] {
  const summaryOf = (m: T) =>
    m.parts
      .flatMap((p) => (p.type === "text" ? [p.text] : []))
      .join(" ")
      .slice(0, MAX_REVIEW_TEXT);
  const out: T[] = [];
  // resumo que espera a próxima mensagem da agente (a anterior não era dela)
  let carry: string[] = [];
  for (const m of messages) {
    if (isReviewMessage(m)) {
      const text = summaryOf(m);
      const prev = out.at(-1);
      if (prev?.role === "assistant") out[out.length - 1] = { ...prev, parts: [...prev.parts, { type: "text", text }] } as T;
      else carry.push(text);
      continue;
    }
    if (carry.length) {
      const parts = carry.map((text) => ({ type: "text" as const, text }));
      carry = [];
      if (m.role === "assistant") {
        out.push({ ...m, parts: [...parts, ...m.parts] } as T);
        continue;
      }
      out.push({ id: `review-${out.length}`, role: "assistant", parts } as unknown as T);
    }
    out.push(m);
  }
  if (carry.length) out.push({ id: `review-${out.length}`, role: "assistant", parts: carry.map((text) => ({ type: "text" as const, text })) } as unknown as T);
  return out;
}
