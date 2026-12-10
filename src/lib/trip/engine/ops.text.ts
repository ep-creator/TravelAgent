import type { Locale } from "@/lib/i18n/locale";

/** Textos dos erros das operações internas (puro, para a tradução dos erros de API também usar). */
export const OPS_TEXT = {
  pt: {
    outlineInReady: "Esta viagem já tem roteiro; mude o esqueleto pelas operações de base e datas.",
    daysNeedFrame: "Aprove o esqueleto antes de montar os dias.",
    profileInvalid: "Não deu para guardar esse detalhe no perfil.",
  },
  en: {
    outlineInReady: "This trip already has an itinerary; change the outline with the base and date operations.",
    daysNeedFrame: "Approve the outline before building the days.",
    profileInvalid: "Couldn't save that detail to the profile.",
  },
} satisfies Record<Locale, unknown>;
