import type { Locale } from "@/lib/i18n/locale";

/** Revisões por viagem por dia (UTC). Mora aqui (puro) para o texto do teto usar o mesmo número. */
export const MAX_RUNS_PER_DAY = 3;

/** Textos da revisão (puro, para a tradução dos erros de API também usar). */
export const REVIEW_TEXT = {
  pt: {
    cap: `Já revisei esta viagem ${MAX_RUNS_PER_DAY} vezes hoje; tente amanhã.`,
    busy: "Esta viagem já está sendo revisada.",
    notFound: "Viagem não encontrada.",
    notReady: "Esta viagem ainda não está pronta; continue na conversa.",
  },
  en: {
    cap: `I've already reviewed this trip ${MAX_RUNS_PER_DAY} times today; try tomorrow.`,
    busy: "This trip is already being reviewed.",
    notFound: "Trip not found.",
    notReady: "This trip isn't ready yet; continue in the chat.",
  },
} satisfies Record<Locale, unknown>;
