import type { Locale } from "@/lib/i18n/locale";
import type { ProfileKey, TravelerProfile } from "@/lib/profile";
import { childrenAgesMissing, missingForItinerary } from "@/lib/profile/missing";
import { lodgingLabel, whenLabel } from "@/lib/profile/topic-labels";

const TEXT = {
  pt: {
    phrase: {
      destination: "o destino",
      party: "quem vai",
      pacing: "o ritmo",
      origin: "de onde vocês saem",
      budget: "o orçamento",
      interests: "o que vocês querem ver",
      driving: "se alguém vai dirigir",
    } as Partial<Record<ProfileKey, string>>,
    and: " e ",
    childrenAges: "a idade das crianças",
    ready: "Já dá para propor o esqueleto da viagem.",
    missing: (m: string) => `Para propor o esqueleto, falta saber ${m}.`,
  },
  en: {
    phrase: {
      destination: "the destination",
      party: "who is going",
      pacing: "the pace",
      origin: "where you're leaving from",
      budget: "the budget",
      interests: "what you want to see",
      driving: "whether anyone will drive",
    } as Partial<Record<ProfileKey, string>>,
    and: " and ",
    childrenAges: "the children's ages",
    ready: "Ready to propose the trip outline.",
    missing: (m: string) => `To propose the trip outline, I still need to know ${m}.`,
  },
} satisfies Record<Locale, unknown>;

/** "a", "a e b", "a, b e c" ("a, b and c"). */
function joinList(items: string[], and: string): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")}${and}${items.at(-1)}`;
}

/** O que falta para o roteiro, numa frase ("o mês (ou as datas) e de onde vocês saem"); vazio se nada falta. */
export function missingText(profile: TravelerProfile, locale: Locale = "pt"): string {
  const T = TEXT[locale];
  // "a época e quantos dias" e "o tipo de hospedagem e se fazem questão…" viram dois itens,
  // para não sair "a época e quantos dias e de onde…"
  return joinList(
    missingForItinerary(profile).flatMap((k) => {
      if (k === "when") return whenLabel(profile, locale).split(T.and);
      if (k === "lodging") return lodgingLabel(profile, locale).split(T.and);
      if (k === "party") return [childrenAgesMissing(profile) ? T.childrenAges : T.phrase.party!];
      return [T.phrase[k] ?? k];
    }),
    T.and,
  );
}

/** O que falta para propor o esqueleto (e depois o roteiro), dito como a agente diria. */
export function readiness(profile: TravelerProfile, locale: Locale = "pt"): { ready: boolean; text: string } {
  const T = TEXT[locale];
  if (!missingForItinerary(profile).length) return { ready: true, text: T.ready };
  return { ready: false, text: T.missing(missingText(profile, locale)) };
}
