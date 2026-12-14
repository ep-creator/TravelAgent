import type { ProfileKey, TravelerProfile } from "@/lib/profile";

/** Campos mínimos para propor o esqueleto da viagem e montar o roteiro. */
export const REQUIRED_FOR_ITINERARY: ProfileKey[] = [
  "destination",
  "when",
  "party",
  "pacing",
  "origin",
  "budget",
  "interests",
  "lodging",
  "driving",
];

export function missingForItinerary(profile: TravelerProfile): ProfileKey[] {
  return REQUIRED_FOR_ITINERARY.filter((key) => {
    switch (key) {
      case "when": {
        const w = profile.when;
        // época e duração: dias + (mês ou data de início), ou as duas datas
        return !((w?.days && (w.month || w.startDate)) || (w?.startDate && w?.endDate));
      }
      case "party": {
        const p = profile.party;
        return !(p?.type && p.size && !childrenAgesMissing(profile));
      }
      case "budget":
        return !(profile.budget?.level || profile.budget?.amount);
      case "interests":
        return !profile.interests?.length;
      case "lodging":
        return !(profile.lodging?.type && profile.lodging.breakfast);
      default:
        return profile[key] === undefined;
    }
  });
}

/** O funil do esqueleto exige os mesmos obrigatórios do roteiro. */
export const missingForFrame = missingForItinerary;

/** Há crianças declaradas e as idades não cobrem todas. */
export function childrenAgesMissing(profile: TravelerProfile): boolean {
  const ages = profile.party?.childrenAges?.length ?? 0;
  const n = profile.party?.children ?? ages; // sem `children`, as idades definem quantas são
  return n > 0 && ages !== n;
}

/** Ordem em que a entrevista avança: o código decide o próximo assunto, o modelo só o formula. */
export const TOPIC_ORDER: ProfileKey[] = [
  "destination",
  "when",
  "party",
  "pacing",
  "origin",
  "budget",
  "interests",
  "lodging",
  "driving",
  "food",
  "avoid",
];

/**
 * Primeiro assunto do funil ainda sem resposta, ou null quando todos foram respondidos.
 * Exceção: só com destinationIdea e os demais obrigatórios preenchidos, devolve "destination" (falta fechar a cidade).
 */
export function nextTopic(profile: TravelerProfile): ProfileKey | null {
  const missing = new Set(missingForItinerary(profile));
  // só a vontade (destinationIdea) passa do 1º assunto, mas o roteiro exige um destino concreto:
  // com os outros obrigatórios respondidos, o destino volta a ser o próximo assunto
  if (missing.size === 1 && missing.has("destination") && profile.destinationIdea !== undefined) return "destination";
  for (const key of TOPIC_ORDER) {
    if (key === "destination") {
      if (profile.destination === undefined && profile.destinationIdea === undefined) return key;
    } else if (REQUIRED_FOR_ITINERARY.includes(key)) {
      if (missing.has(key)) return key;
    } else if (profile[key] === undefined) {
      return key;
    }
  }
  return null;
}
