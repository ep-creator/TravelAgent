import { frameBudget } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";
import type { Locale } from "@/lib/i18n/locale";
import { formatDateRange, numberFmt } from "@/lib/i18n/format";
import type { ProfileKey, TravelerProfile } from "@/lib/profile";
import { same } from "@/lib/text";
import { currencyOf, formatRange, isCurrencyCode } from "@/lib/trip/budget";

const TEXT = {
  pt: {
    party: { solo: "Sozinho(a)", couple: "Casal", friends: "Amigos", family: "Família" },
    pacing: { slow: "Tranquilo", balanced: "Equilibrado", intense: "Intenso" },
    lodgingType: { hotel: "Hotel", apartment: "Apartamento", guesthouse: "Pousada", hostel: "Hostel" },
    breakfast: { required: "café da manhã indispensável", nice: "café da manhã desejável", no: "sem questão de café da manhã" },
    driving: { yes: "Sim", no: "Não", "if-worth": "Se valer a pena" },
    budget: { economic: "Econômico", moderate: "Moderado", comfortable: "Confortável", luxury: "Sem economizar" },
    priority: { low: "Pouca prioridade", medium: "Importante", high: "Prioridade alta" },
    days: (n: number) => `${n} dias`,
    without: (r: string) => `sem ${r}`,
    people: (n: number) => `${n} pessoas`,
    children: (n: number, ages: string) => `${n} ${n === 1 ? "criança" : "crianças"}${ages ? ` (${ages} anos)` : ""}`,
    labels: {
      destination: "Destino", idea: "Ideia", party: "Quem", when: "Quando", pacing: "Ritmo", lodging: "Hospedagem",
      driving: "Dirigir", food: "Comida", interests: "Gosta de", avoid: "Evitar", notes: "Anotações", origin: "Saindo de", budget: "Orçamento",
    },
    status: { draft: "rascunho", approved: "aprovado" },
    nights: (n: number) => `${n} ${n === 1 ? "noite" : "noites"}`,
    hotelToChoose: (area: string) => `${area} · hotel a escolher`,
    lodgingTbd: "hospedagem a definir",
  },
  en: {
    party: { solo: "Solo", couple: "Couple", friends: "Friends", family: "Family" },
    pacing: { slow: "Relaxed", balanced: "Balanced", intense: "Packed" },
    lodgingType: { hotel: "Hotel", apartment: "Apartment", guesthouse: "Guesthouse", hostel: "Hostel" },
    breakfast: { required: "breakfast is a must", nice: "breakfast is a plus", no: "breakfast doesn't matter" },
    driving: { yes: "Yes", no: "No", "if-worth": "If it's worth it" },
    budget: { economic: "Budget", moderate: "Moderate", comfortable: "Comfortable", luxury: "No expense spared" },
    priority: { low: "Low priority", medium: "Important", high: "High priority" },
    days: (n: number) => `${n} ${n === 1 ? "day" : "days"}`,
    without: (r: string) => `no ${r}`,
    people: (n: number) => `${n} people`,
    children: (n: number, ages: string) => `${n} ${n === 1 ? "child" : "children"}${ages ? ` (ages ${ages})` : ""}`,
    labels: {
      destination: "Destination", idea: "Idea", party: "Who", when: "When", pacing: "Pace", lodging: "Lodging",
      driving: "Driving", food: "Food", interests: "Into", avoid: "Avoid", notes: "Notes", origin: "Leaving from", budget: "Budget",
    },
    status: { draft: "draft", approved: "approved" },
    nights: (n: number) => `${n} ${n === 1 ? "night" : "nights"}`,
    hotelToChoose: (area: string) => `${area} · hotel to be chosen`,
    lodgingTbd: "lodging to be decided",
  },
} satisfies Record<Locale, unknown>;

/** Partes do lugar sem repetir nomes iguais (ignora maiúsculas e acentos): "Tóquio, Tóquio, Japão" vira "Tóquio, Japão". */
export function placeParts(d: { name: string; admin1?: string; country?: string }): string[] {
  const out: string[] = [];
  for (const part of [d.name, d.admin1, d.country]) {
    if (part && !out.some((o) => same(o, part))) out.push(part);
  }
  return out;
}

export function placeLabel(d: { name: string; admin1?: string; country?: string }): string {
  return placeParts(d).join(", ");
}

export type Row = { key: ProfileKey; label: string; value?: string };

/** Como escrever datas e dinheiro: a tela fala como gente; a IA recebe o dado exato. */
type Writing = { dates: (start: string, end: string) => string; money: (amount: number, currency: string) => string };

/**
 * As linhas do caderno, para a tela: "29 dez a 15 jan", "R$ 9.000". `planCurrency` é a moeda do esqueleto: vale quando a
 * pessoa não disse nenhuma, porque a tela pode estar em outro idioma que o da viagem.
 */
export function profileRows(p: TravelerProfile, locale: Locale = "pt", planCurrency?: string): Row[] {
  return rowsWith(p, locale, {
    dates: (start, end) => formatDateRange(start, end, locale),
    money: (amount, currency) => formatRange({ low: amount, high: amount }, currency, locale),
  }, planCurrency);
}

/** As mesmas linhas para o dossiê da IA: datas com o ano ("2026-12-29 → 2027-01-15") e o código da moeda ("BRL 9.000"). */
export function briefRows(p: TravelerProfile, locale: Locale = "pt"): Row[] {
  return rowsWith(p, locale, {
    dates: (start, end) => `${start} → ${end}`,
    money: (amount, currency) => `${currency} ${numberFmt(locale).format(amount)}`,
  });
}

/** A moeda que a pessoa disse ("US$", que não é código, fica como está); sem ela, a do plano ou a padrão da conta (`currencyOf`). */
function writtenCurrency(p: TravelerProfile, locale: Locale, planCurrency?: string): string {
  const said = p.budget?.currency;
  if (!said) return planCurrency || currencyOf(p, locale);
  return isCurrencyCode(said) ? currencyOf(p, locale) : said;
}

function rowsWith(p: TravelerProfile, locale: Locale, write: Writing, planCurrency?: string): Row[] {
  const T = TEXT[locale];
  const L = T.labels;
  const when = [p.when?.month, p.when?.days ? T.days(p.when.days) : undefined,
    p.when?.startDate && p.when?.endDate ? write.dates(p.when.startDate, p.when.endDate) : undefined]
    .filter(Boolean)
    .join(" · ");
  const food = [p.food?.priority ? T.priority[p.food.priority] : undefined, ...(p.food?.likes ?? []),
    ...(p.food?.restrictions ?? []).map((r) => T.without(r))]
    .filter(Boolean)
    .join(", ");
  const party = p.party
    ? [T.party[p.party.type], p.party.size && p.party.size > 2 ? T.people(p.party.size) : undefined,
        p.party.children ? T.children(p.party.children, p.party.childrenAges?.join(", ") ?? "") : undefined,
        p.party.notes]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  const budget = p.budget
    ? [p.budget.level ? T.budget[p.budget.level] : undefined,
        p.budget.amount ? write.money(p.budget.amount, writtenCurrency(p, locale, planCurrency)) : undefined]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  const lodging = p.lodging
    ? [T.lodgingType[p.lodging.type], p.lodging.breakfast ? T.breakfast[p.lodging.breakfast] : undefined, p.lodging.notes]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return [
    {
      key: "destination",
      // a ideia de destino só aparece enquanto não há destino concreto
      label: p.destination ? L.destination : L.idea,
      value: p.destination ? placeLabel(p.destination) : p.destinationIdea,
    },
    { key: "party", label: L.party, value: party },
    { key: "when", label: L.when, value: when || undefined },
    { key: "pacing", label: L.pacing, value: p.pacing ? T.pacing[p.pacing] : undefined },
    { key: "lodging", label: L.lodging, value: lodging },
    { key: "driving", label: L.driving, value: p.driving ? T.driving[p.driving] : undefined },
    { key: "food", label: L.food, value: food || undefined },
    { key: "interests", label: L.interests, value: p.interests?.join(", ") || undefined },
    { key: "avoid", label: L.avoid, value: p.avoid?.join(", ") || undefined },
    { key: "notes", label: L.notes, value: p.notes?.join("; ") || undefined },
    { key: "origin", label: L.origin, value: p.origin },
    { key: "budget", label: L.budget, value: budget || undefined },
  ];
}

export type FrameSummary = {
  /** rótulo do selo, no idioma pedido ("rascunho"/"aprovado", "draft"/"approved") */
  status: string;
  approved: boolean;
  bases: { id: string; name: string; nights: string; stay: string }[];
  /** total parcial do esqueleto (frameBudget), na moeda do frame */
  total: string;
};

/** O resumo do esqueleto para o caderno: bases com noites, hotel escolhido, total parcial e selo. */
export function frameSummary(frame: TripFrame, profile: TravelerProfile, locale: Locale = "pt"): FrameSummary {
  const T = TEXT[locale];
  return {
    status: T.status[frame.status],
    approved: frame.status === "approved",
    bases: frame.bases.map((b) => {
      const area = b.areas[b.chosenArea];
      const stay = b.chosenStay === null ? undefined : area?.stays[b.chosenStay];
      return {
        id: b.id,
        name: b.name,
        nights: T.nights(b.nights),
        stay: stay ? stay.name : area ? T.hotelToChoose(area.name) : T.lodgingTbd,
      };
    }),
    total: formatRange(frameBudget(frame, profile).total, frame.currency, locale),
  };
}
