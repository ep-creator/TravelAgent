import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { chosenOf } from "./display/dayview";
import { withWalkTimes } from "./build/build";
import { remapMeals } from "./edit";
import { breakfastItem, CHECKIN_PREFIX, isBreakfastTitle } from "./build/meals";
import { SLOTS, type Item, type Trip } from "./schema";

/** O que o item de check-in diz, por idioma. */
const LODGING_TEXT = {
  pt: { title: (stay: string) => `${CHECKIN_PREFIX} ${stay}`, note: (area: string) => `Hospedagem em ${area}.` },
  en: { title: (stay: string) => `${CHECKIN_PREFIX} ${stay}`, note: (area: string) => `Staying in ${area}.` },
} satisfies Record<Locale, unknown>;

const AFTERNOON_RANK = SLOTS.indexOf("afternoon");

/** Põe o item como o primeiro do período da tarde (ou onde a tarde começaria, se o dia não tiver tarde). */
function insertFirstInAfternoon(items: Item[], item: Item): Item[] {
  const at = items.findIndex((it) => SLOTS.indexOf(it.slot) >= AFTERNOON_RANK);
  const i = at < 0 ? items.length : at;
  return [...items.slice(0, i), item, ...items.slice(i)];
}

const sameItem = (a: Item, b: Item) => JSON.stringify(a) === JSON.stringify(b);

/** Onde reconciliar: só estas bases (todas, sem `baseIds`) e, com `days`, só estes dias (pelo `n`). */
export type LodgingScope = { baseIds?: string[]; days?: number[] };

/**
 * Garante, para as bases dadas (todas, sem `baseIds`), os itens que o código gera a partir do hotel escolhido:
 * o check-in (1º item da tarde do 1º dia da base) e o café da manhã (1º item dos dias cuja noite anterior foi na base,
 * só se o hotel tem café). Com `days`, só esses dias são tocados (um ajuste ou troca de dias não devolve o que a pessoa
 * tirou à mão nos outros), e o 1º dia da viagem, sem noite antes, perde o café que tenha chegado de outro dia.
 * Os demais itens ficam como estão; `near` das refeições é remapeado e os tempos a pé, recalculados só nos dias que
 * mudaram. Pura: sem frame, devolve a mesma viagem. Aceita ainda a forma antiga `reconcileLodging(trip, baseIds)`.
 */
export function reconcileLodging(trip: Trip, scope?: string[] | LodgingScope): Trip {
  const frame = trip.frame;
  if (!frame) return trip;
  const { baseIds, days: dayNums } = Array.isArray(scope) ? { baseIds: scope, days: undefined } : (scope ?? {});
  const locale = localeOrDefault(trip.lang);
  const T = LODGING_TEXT[locale];
  const wanted = new Set(baseIds ?? frame.bases.map((b) => b.id));
  const onlyDays = dayNums ? new Set(dayNums) : undefined;
  const baseById = new Map(frame.bases.map((b) => [b.id, b]));
  const byId = new Map(trip.places.map((p) => [p.id, p]));
  const firstDayOf = new Map<string, number>();
  trip.days.forEach((d, i) => {
    if (d.base && !firstDayOf.has(d.base)) firstDayOf.set(d.base, i);
  });

  let changed = false;
  const days = trip.days.map((day, i) => {
    if (onlyDays && !onlyDays.has(day.n)) return day;
    const ownBase = day.base && wanted.has(day.base) ? baseById.get(day.base) : undefined;
    const prevId = i > 0 ? trip.days[i - 1].base : undefined;
    const nightBase = prevId && wanted.has(prevId) ? baseById.get(prevId) : undefined;
    // sem noite antes (1º dia da viagem): no escopo de dias, um café que veio de outro dia sai
    const noNight = !!onlyDays && i === 0;
    if (!ownBase && !nightBase && !noNight) return day;

    let items = day.items;
    if (ownBase) {
      const stay = chosenOf(ownBase).stay;
      const old = items.filter((it) => it.role === "lodging");
      items = items.filter((it) => it.role !== "lodging");
      if (stay && firstDayOf.get(ownBase.id) === i) {
        const next: Item = {
          slot: "afternoon",
          role: "lodging",
          placeId: null,
          title: T.title(stay.name),
          note: T.note(chosenOf(ownBase).area?.name ?? ownBase.name),
          walkMinFromPrev: null,
        };
        items = insertFirstInAfternoon(items, old.length === 1 && sameItem(old[0], next) ? old[0] : next);
      }
    }
    if (noNight) items = items.filter((it) => !(it.role === "meal" && isBreakfastTitle(it.title)));
    if (nightBase) {
      const wantBreakfast = chosenOf(nightBase).stay?.breakfast === true;
      const hasBreakfast = items.some((it) => it.role === "meal" && isBreakfastTitle(it.title));
      if (!wantBreakfast && hasBreakfast) items = items.filter((it) => !(it.role === "meal" && isBreakfastTitle(it.title)));
      if (wantBreakfast && !hasBreakfast) items = [breakfastItem(locale), ...items];
    }

    if (items.length === day.items.length && items.every((it, k) => it === day.items[k])) return day;
    changed = true;
    return withWalkTimes({ ...day, items: remapMeals(day.items, items) }, byId);
  });

  return changed ? { ...trip, days } : trip;
}
