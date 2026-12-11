import type { Locale } from "@/lib/i18n/locale";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * O texto curto da mensagem da revisão na conversa (puro). É o único texto dela que vai ao modelo: só contagens e os
 * rótulos do motor do que foi corrigido sozinho, nunca as mensagens dos achados (essas vão no bloco de dados do prompt).
 */
export const REVIEW_CHAT_TEXT = {
  pt: {
    summary: (o: { ask: number; warn: number; applied: string[] }) => {
      const parts = [o.ask ? plural(o.ask, "pergunta", "perguntas") : "", o.warn ? plural(o.warn, "aviso", "avisos") : ""].filter(Boolean);
      const head = parts.length ? `Revisei a viagem: ${parts.join(", ")}.` : "Revisei a viagem.";
      return o.applied.length ? `${head} Corrigi sozinho: ${o.applied.join(" ")}` : head;
    },
  },
  en: {
    summary: (o: { ask: number; warn: number; applied: string[] }) => {
      const parts = [o.ask ? plural(o.ask, "question", "questions") : "", o.warn ? plural(o.warn, "warning", "warnings") : ""].filter(Boolean);
      const head = parts.length ? `I reviewed the trip: ${parts.join(", ")}.` : "I reviewed the trip.";
      return o.applied.length ? `${head} Fixed on my own: ${o.applied.join(" ")}` : head;
    },
  },
} satisfies Record<Locale, unknown>;
