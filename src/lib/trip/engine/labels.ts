import type { Locale } from "@/lib/i18n/locale";
import { nightShiftsText, type NightShift } from "../rules/night-limits";
import type { TripOp } from "./ops";
import type { PriceChange } from "./price-change";

/**
 * Os rótulos curtos (no idioma da viagem) do que cada operação faz. Puro e sem dependências de servidor: o motor os
 * usa no que aplicou e a tela os usa para descrever uma correção proposta (só tipos de ops.ts entram aqui).
 */

/**
 * O que o rótulo sabe além da operação: o setNights leva as outras bases cujas noites mudaram junto; o cheaper, o que
 * aconteceu com o preço (ausente = ainda não aplicado: o rótulo descreve só o pedido).
 */
export type LabelExtra = { others?: NightShift[]; price?: PriceChange };
export type Labelled = TripOp & LabelExtra;

/** Um rótulo por tipo de operação: operação nova sem rótulo não compila. */
type LabelFns = { [K in TripOp["kind"]]: (o: Extract<TripOp, { kind: K }> & LabelExtra) => string };

const CHEAPER = {
  pt: {
    asked: "Tentar deixar o roteiro mais barato.",
    lower: "Roteiro mais barato.",
    notLower: "Pedido para deixar mais barato: o preço não baixou.",
    unknown: "Pedido para deixar mais barato: não deu para confirmar se o preço baixou.",
  },
  en: {
    asked: "Try to make the itinerary cheaper.",
    lower: "Cheaper itinerary.",
    notLower: "Request to make it cheaper: the price didn't go down.",
    unknown: "Request to make it cheaper: couldn't confirm whether the price went down.",
  },
} satisfies Record<Locale, Record<PriceChange | "asked", string>>;

const LABELS: Record<Locale, LabelFns> = {
  pt: {
    moveItem: (o) => `Dia ${o.day} reordenado.`,
    moveToDay: (o) => `Parada movida para o dia ${o.toDay}.`,
    updateItem: (o) => `Parada do dia ${o.day} atualizada.`,
    removeItem: (o) => `Parada removida do dia ${o.day}.`,
    addItem: (o) => `Parada adicionada ao dia ${o.day}.`,
    updateDay: (o) => `Dia ${o.day} atualizado.`,
    swapDays: (o) => `Dias ${o.dayA} e ${o.dayB} trocados.`,
    renameTrip: () => "Viagem renomeada.",
    addRule: () => "Regra adicionada.",
    removeRule: () => "Regra removida.",
    addFact: () => "Fato anotado.",
    removeFact: () => "Fato removido.",
    swapStop: (o) => `Parada trocada no dia ${o.day}.`,
    refineDays: (o) => (o.day !== undefined ? `Dia ${o.day} ajustado.` : "Roteiro ajustado."),
    setHotel: () => "Hotel trocado.",
    setArea: () => "Bairro trocado.",
    setCar: (o) => (o.use ? "Carro incluído." : "Carro removido."),
    setFlight: () => "Voo trocado.",
    setStayType: () => "Tipo de hospedagem trocado.",
    pinHotel: (o) => `Hotel escolhido: ${o.name}.`,
    setNights: (o) => `${o.base}: ${o.nights} ${o.nights === 1 ? "noite" : "noites"}${nightShiftsText(o.others)}.`,
    removeBase: (o) => `Base ${o.base} removida.`,
    addBase: (o) => `Base ${o.name} adicionada.`,
    replaceBase: (o) => `Base ${o.base} trocada por ${o.name}.`,
    setDates: (o) => `Datas: ${o.start} a ${o.end}.`,
    cheaper: (o) => CHEAPER.pt[o.price ?? "asked"],
    frameCustom: () => "Esqueleto ajustado.",
    setProfile: () => "Perfil atualizado.",
    setOutline: () => "Esqueleto proposto.",
    setDays: () => "Roteiro montado.",
  },
  en: {
    moveItem: (o) => `Day ${o.day} reordered.`,
    moveToDay: (o) => `Stop moved to day ${o.toDay}.`,
    updateItem: (o) => `Stop on day ${o.day} updated.`,
    removeItem: (o) => `Stop removed from day ${o.day}.`,
    addItem: (o) => `Stop added to day ${o.day}.`,
    updateDay: (o) => `Day ${o.day} updated.`,
    swapDays: (o) => `Days ${o.dayA} and ${o.dayB} swapped.`,
    renameTrip: () => "Trip renamed.",
    addRule: () => "Rule added.",
    removeRule: () => "Rule removed.",
    addFact: () => "Fact noted.",
    removeFact: () => "Fact removed.",
    swapStop: (o) => `Stop swapped on day ${o.day}.`,
    refineDays: (o) => (o.day !== undefined ? `Day ${o.day} adjusted.` : "Itinerary adjusted."),
    setHotel: () => "Hotel changed.",
    setArea: () => "Neighborhood changed.",
    setCar: (o) => (o.use ? "Car added." : "Car removed."),
    setFlight: () => "Flight changed.",
    setStayType: () => "Lodging type changed.",
    pinHotel: (o) => `Hotel chosen: ${o.name}.`,
    setNights: (o) => `${o.base}: ${o.nights} ${o.nights === 1 ? "night" : "nights"}${nightShiftsText(o.others)}.`,
    removeBase: (o) => `Base ${o.base} removed.`,
    addBase: (o) => `Base ${o.name} added.`,
    replaceBase: (o) => `Base ${o.base} replaced by ${o.name}.`,
    setDates: (o) => `Dates: ${o.start} to ${o.end}.`,
    cheaper: (o) => CHEAPER.en[o.price ?? "asked"],
    frameCustom: () => "Outline adjusted.",
    setProfile: () => "Profile updated.",
    setOutline: () => "Outline proposed.",
    setDays: () => "Itinerary built.",
  },
};

/** O rótulo de uma operação (com o que o motor sabe além dela, como as noites das outras bases). */
export function labelOf(op: Labelled, locale: Locale): string {
  return (LABELS[locale][op.kind] as (o: Labelled) => string)(op);
}

/**
 * Descreve uma correção ainda não aplicada, com os rótulos do motor: base pelo nome quando a tela o conhece. Serve à
 * tela da revisão (o rótulo que o modelo escreveu vem junto, mas é o motor que diz o que a correção faz).
 */
export function describeOps(ops: readonly TripOp[], locale: Locale, baseName?: (id: string) => string | undefined): string {
  return ops
    .map((op) => {
      const named = "base" in op && typeof op.base === "string" ? baseName?.(op.base) : undefined;
      return labelOf((named ? { ...op, base: named } : op) as Labelled, locale);
    })
    .join(" ");
}
