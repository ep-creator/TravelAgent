import { z } from "zod";
import { TripFrameSchema } from "@/lib/frame/schema";
import { TravelerProfileSchema } from "@/lib/profile";
import type { Locale } from "@/lib/i18n/locale";

/** Resposta 400 de /api/trips sem esqueleto aprovado (a tela de montagem reconhece este texto). */
export const FRAME_REQUIRED = "Aprove o esqueleto primeiro.";
/** O que a tela de montagem diz junto com FRAME_REQUIRED. */
export const FRAME_REQUIRED_HINT = "Volte à conversa (ou comece uma nova) e aprove o esqueleto; depois o botão “Montar roteiro” volta a funcionar.";
/** FRAME_REQUIRED no idioma do pedido. */
export const frameRequired = (l: Locale) => (l === "en" ? "Approve the trip outline first." : FRAME_REQUIRED);
/** A tela de montagem aberta sem nada vindo da conversa. */
export const NOTHING_TO_BUILD =
  "Converse com a agente primeiro: depois de responder tudo o que a agente pergunta e aprovar o esqueleto, o botão “Montar roteiro” aparece.";

/** Limites das falas do viajante; o cliente e o servidor cortam do mesmo jeito. */
export const MAX_USER_TEXTS = 30;
export const MAX_USER_TEXT_CHARS = 2000;

/** Corpo de /api/trips. As falas são cortadas (últimas 30, até 2000 caracteres), nunca rejeitadas por tamanho. */
export const TripBodySchema = z.object({
  profile: TravelerProfileSchema,
  userTexts: z
    .array(z.string())
    .transform((xs) => xs.slice(-MAX_USER_TEXTS).map((x) => x.slice(0, MAX_USER_TEXT_CHARS)))
    .optional(),
  /** Esqueleto da viagem; a rota só monta o roteiro com ele aprovado. */
  frame: TripFrameSchema.optional(),
});
