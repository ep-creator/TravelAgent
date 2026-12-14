import type { Locale } from "@/lib/i18n/locale";
import type { ProfileKey, TravelerProfile } from "@/lib/profile";
import { childrenAgesMissing } from "./missing";

export const TOPIC_LABEL: Record<ProfileKey, string> = {
  destination: "destino (ou a vontade de viagem)",
  destinationIdea: "ideia de destino",
  origin: "cidade de saída",
  party: "quem vai viajar",
  when: "a época e quantos dias",
  pacing: "ritmo da viagem",
  lodging: "o tipo de hospedagem e se fazem questão de café da manhã",
  driving: "se alguém vai dirigir",
  food: "comida",
  interests: "o que vocês querem ver (interesses)",
  avoid: "o que evitar",
  notes: "anotações",
  budget: "o orçamento",
};

/** Os rótulos dos assuntos e as partes que faltam, por idioma (o português é o de sempre). */
const LABELS = {
  pt: {
    topic: TOPIC_LABEL,
    monthOrDates: "o mês (ou as datas)",
    howManyDays: "quantos dias",
    breakfast: "se fazem questão de café da manhã",
    lodgingType: "o tipo de hospedagem",
    childrenAges: "a idade das crianças",
  },
  en: {
    topic: {
      destination: "destination (or the kind of trip they want)",
      destinationIdea: "destination idea",
      origin: "departure city",
      party: "who is traveling",
      when: "when and for how many days",
      pacing: "trip pace",
      lodging: "the type of lodging and whether breakfast matters",
      driving: "whether anyone will drive",
      food: "food",
      interests: "what they want to see (interests)",
      avoid: "what to avoid",
      notes: "notes",
      budget: "the budget",
    } satisfies Record<ProfileKey, string>,
    monthOrDates: "the month (or the dates)",
    howManyDays: "how many days",
    breakfast: "whether breakfast matters",
    lodgingType: "the type of lodging",
    childrenAges: "the children's ages",
  },
} satisfies Record<Locale, unknown>;

/** O que falta da época: com dias, só o mês (ou as datas); com mês ou datas, só os dias; sem nada, os dois. */
export function whenLabel(profile: TravelerProfile, locale: Locale = "pt"): string {
  const L = LABELS[locale];
  const w = profile.when;
  const temDias = Boolean(w?.days || (w?.startDate && w?.endDate));
  const temEpoca = Boolean(w?.month || w?.startDate);
  if (temDias && !temEpoca) return L.monthOrDates;
  if (temEpoca && !temDias) return L.howManyDays;
  return L.topic.when;
}

/** O que falta da hospedagem: só o tipo, só o café, ou os dois. */
export function lodgingLabel(profile: TravelerProfile, locale: Locale = "pt"): string {
  const L = LABELS[locale];
  const temTipo = Boolean(profile.lodging?.type);
  const temCafe = Boolean(profile.lodging?.breakfast);
  if (temTipo && !temCafe) return L.breakfast;
  if (temCafe && !temTipo) return L.lodgingType;
  return L.topic.lodging;
}

/** Quem vai: com crianças sem idades, só pede as idades. */
export function partyLabel(profile: TravelerProfile, locale: Locale = "pt"): string {
  return childrenAgesMissing(profile) ? LABELS[locale].childrenAges : LABELS[locale].topic.party;
}

/** Rótulo do assunto para este perfil: "when", "lodging" e "party" dizem só o que falta. */
export function topicLabel(key: ProfileKey, profile: TravelerProfile, locale: Locale = "pt"): string {
  if (key === "when") return whenLabel(profile, locale);
  if (key === "lodging") return lodgingLabel(profile, locale);
  if (key === "party") return partyLabel(profile, locale);
  return LABELS[locale].topic[key];
}

/** O rótulo fixo de um assunto (sem olhar o perfil). */
export const topicName = (key: ProfileKey, locale: Locale = "pt"): string => LABELS[locale].topic[key];
