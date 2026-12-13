import type { Locale } from "@/lib/i18n/locale";

/** Resposta 400 de montar a viagem sem esqueleto aprovado (a tela de montagem reconhece este texto). */
export const FRAME_REQUIRED = "Aprove o esqueleto primeiro.";
/** FRAME_REQUIRED no idioma do pedido. */
export const frameRequired = (l: Locale) => (l === "en" ? "Approve the trip outline first." : FRAME_REQUIRED);

/** Limites das falas do viajante; o cliente e o servidor cortam do mesmo jeito. */
export const MAX_USER_TEXTS = 30;
export const MAX_USER_TEXT_CHARS = 2000;
