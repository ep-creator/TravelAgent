import { intlTag, localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { frameBudget, frameDays } from "@/lib/frame/budget";
import type { TravelerProfile } from "@/lib/profile";
import type { Source } from "@/lib/sources/serpapi";
import type { PlaceKind } from "@/lib/tools/places";
import { isMealKind } from "./build/meals";
import { plus, times, type Range } from "./range";
import type { Trip } from "./schema";

/** Pessoas assumidas quando o perfil diz o tipo do grupo mas não o tamanho. */
export const PEOPLE_BY_TYPE: Record<NonNullable<TravelerProfile["party"]>["type"], number> = { solo: 1, couple: 2, family: 3, friends: 3 };

export type BudgetLine = {
  key: "flights" | "legs" | "lodging" | "car" | "food" | "transport" | "activities";
  label: string;
  range: Range;
  /** De onde vem o número (viagens sem esqueleto não têm). */
  source?: Source;
};
export type Budget = {
  currency: string;
  people: number;
  /** true quando o número de pessoas veio do tipo do grupo, não do perfil */
  peopleAssumed: boolean;
  nights: number;
  lines: BudgetLine[];
  total: Range;
};

/** Código de moeda: 3 letras, em qualquer caixa. "US$" não é. */
export const isCurrencyCode = (c: string): boolean => /^[A-Za-z]{3}$/.test(c);

/** Moeda do perfil se for um código de 3 letras (em caixa alta); qualquer outra coisa ("US$", "real") vira BRL (USD em inglês). */
export function currencyOf(profile: TravelerProfile, locale: Locale = "pt"): string {
  const c = profile.budget?.currency;
  return c && isCurrencyCode(c) ? c.toUpperCase() : locale === "en" ? "USD" : "BRL";
}

/** Pessoas do grupo: o tamanho informado ou o padrão do tipo (assumed). Sem grupo, 1. */
export function peopleOf(profile: TravelerProfile): { people: number; assumed: boolean } {
  const party = profile.party;
  if (party?.size) return { people: party.size, assumed: false };
  return { people: party ? PEOPLE_BY_TYPE[party.type] : 1, assumed: true };
}

/** Faixa com as pontas na ordem (o modelo às vezes inverte). */
export function orderRange(r: Range): Range {
  return r.low <= r.high ? { low: r.low, high: r.high } : { low: r.high, high: r.low };
}


/** Refeição (restaurante, café, mercado): o preço já está na linha diária de comida. */
const isMealKindId = (kind: PlaceKind | undefined) => !!kind && isMealKind(kind);

/**
 * Orçamento estimado somado pelo código (não confia em total do modelo):
 * voos × pessoas, noites × diária, dias × pessoas × comida e transporte, atividades × pessoas.
 * null quando a viagem não tem custos (viagens antigas).
 */
export function estimateBudget(trip: Trip): Budget | null {
  if (trip.frame) return budgetFromFrame(trip, trip.frame);
  const c = trip.costs;
  if (!c) return null;
  const { people, assumed: peopleAssumed } = peopleOf(trip.profile);
  const days = trip.days.length;
  const nights = Math.max(1, days - 1);

  // refeições (restaurante, café, mercado) já estão na linha "Comida": não somam de novo nas atividades
  const kindById = new Map(trip.places.map((p) => [p.id, p.kind]));
  const priced = trip.days
    .flatMap((d) => d.items)
    .filter((it) => it.price && !isMealKindId(kindById.get(it.placeId ?? "")));
  const activitiesPerPerson = priced.reduce<Range>((sum, it) => plus(sum, orderRange(it.price!)), { low: 0, high: 0 });

  const lines: BudgetLine[] = [
    { key: "flights", label: "Voos ida e volta", range: times(orderRange(c.flightPerPerson), people) },
    { key: "lodging", label: `Hospedagem (${nights} ${nights === 1 ? "noite" : "noites"})`, range: times(orderRange(c.lodgingPerNight), nights) },
    { key: "food", label: "Comida", range: times(orderRange(c.foodPerDayPerPerson), days * people) },
    { key: "transport", label: "Transporte local", range: times(orderRange(c.localTransportPerDayPerPerson), days * people) },
  ];
  // sem nenhum preço nas atividades (ex.: nenhum lugar real), a linha não entra: "Grátis" seria mentira
  if (priced.length) lines.push({ key: "activities", label: "Atrações e passeios", range: times(activitiesPerPerson, people) });
  const total = lines.reduce<Range>((sum, l) => plus(sum, l.range), { low: 0, high: 0 });

  return { currency: currencyOf(trip.profile, localeOrDefault(trip.lang)), people, peopleAssumed, nights, lines, total };
}

/**
 * Com esqueleto: as linhas do frame (voo, trechos, hospedagem, carro, comida, transporte local), cada uma com a origem,
 * mais os ingressos dos itens que não são refeição × pessoas. Os custos do modelo ficam de fora.
 */
function budgetFromFrame(trip: Trip, frame: NonNullable<Trip["frame"]>): Budget {
  const people = frame.people.adults + frame.people.children;
  const lines: BudgetLine[] = frameBudget(frame, trip.profile).lines.map((l) => ({ ...l }));
  const priced = trip.days.flatMap((d) => d.items).filter((it) => it.price && it.role !== "meal");
  if (priced.length) {
    const perPerson = priced.reduce<Range>((sum, it) => plus(sum, orderRange(it.price!)), { low: 0, high: 0 });
    lines.push({ key: "activities", label: "Atrações e passeios", range: times(perPerson, people), source: "estimate" });
  }
  const total = lines.reduce<Range>((sum, l) => plus(sum, l.range), { low: 0, high: 0 });
  return { currency: frame.currency || currencyOf(trip.profile, localeOrDefault(trip.lang)), people, peopleAssumed: false, nights: Math.max(1, frameDays(frame) - 1), lines, total };
}

const FREE: Record<Locale, string> = { pt: "Grátis", en: "Free" };

/** "R$ 80–150" (símbolo uma vez), "R$ 60" quando as pontas coincidem, "Grátis" quando o máximo é 0. */
export function formatRange(r: Range, currency: string, locale: Locale = "pt"): string {
  const { low, high } = orderRange(r);
  if (high === 0) return FREE[locale];
  const digits = { minimumFractionDigits: 0, maximumFractionDigits: 0 };
  const plain = new Intl.NumberFormat(intlTag(locale), digits);
  const tail = low === high ? "" : `–${plain.format(high)}`;
  let head: string;
  try {
    head = new Intl.NumberFormat(intlTag(locale), { style: "currency", currency, ...digits }).format(low);
  } catch {
    // código que o Intl não conhece (ex.: "US$"): número pt-BR com o código na frente, em vez de derrubar a tela
    head = `${currency} ${plain.format(low)}`;
  }
  // o Intl usa espaço não separável entre símbolo e número; o texto da tela usa espaço comum
  return `${head}${tail}`.replace(/[\u00a0\u202f]/g, " ");
}

/** Preço de um item do roteiro: "≈ R$ 80–150 por pessoa (estimativa)" ou "Grátis (estimativa)". */
export function formatItemPrice(r: Range, currency: string, locale: Locale = "pt"): string {
  if (locale === "en") return orderRange(r).high === 0 ? "Free (estimate)" : `≈ ${formatRange(r, currency, locale)} per person (estimate)`;
  return orderRange(r).high === 0 ? "Grátis (estimativa)" : `≈ ${formatRange(r, currency)} por pessoa (estimativa)`;
}
