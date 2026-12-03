import { childrenAgesMissing, lodgingLabel, missingForItinerary, whenLabel, type ProfileKey, type TravelerProfile } from "@/lib/profile";

const PHRASE: Partial<Record<ProfileKey, string>> = {
  destination: "o destino",
  party: "quem vai",
  pacing: "o ritmo",
  origin: "de onde vocês saem",
  budget: "o orçamento",
  interests: "o que vocês querem ver",
  driving: "se alguém vai dirigir",
};

/** "a", "a e b", "a, b e c". */
function joinPt(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;
}

/** O que falta para o roteiro, numa frase ("o mês (ou as datas) e de onde vocês saem"); vazio se nada falta. */
export function missingText(profile: TravelerProfile): string {
  // "a época e quantos dias" e "o tipo de hospedagem e se fazem questão…" viram dois itens,
  // para não sair "a época e quantos dias e de onde…"
  return joinPt(
    missingForItinerary(profile).flatMap((k) => {
      if (k === "when") return whenLabel(profile).split(" e ");
      if (k === "lodging") return lodgingLabel(profile).split(" e ");
      if (k === "party") return [childrenAgesMissing(profile) ? "a idade das crianças" : PHRASE.party!];
      return [PHRASE[k] ?? k];
    }),
  );
}

/** O que falta para propor o esqueleto (e depois o roteiro), dito como a agente diria. */
export function readiness(profile: TravelerProfile): { ready: boolean; text: string } {
  if (!missingForItinerary(profile).length) return { ready: true, text: "Já dá para propor o esqueleto da viagem." };
  return { ready: false, text: `Para propor o esqueleto, falta saber ${missingText(profile)}.` };
}
