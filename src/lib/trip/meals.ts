import type { TravelerProfile } from "@/lib/profile";
import { haversineM, type Place, type PlaceKind } from "@/lib/tools/places";
import type { Day, Item } from "./schema";
import type { Locale } from "@/lib/i18n/locale";

/** Tipos de lugar que são refeição (não contam como atração; a troca de refeição só oferece estes). */
export const MEAL_KINDS: readonly PlaceKind[] = ["food", "cafe", "market"];
export const isMealKind = (kind: PlaceKind) => MEAL_KINDS.includes(kind);

/** Raio em volta da âncora em que a refeição deve ficar. */
export const MEAL_RADIUS_M = 800;
/** Refeições com lugar por dia (o café no hotel não tem lugar). */
const MAX_PLACED_MEALS = 2;
export const BREAKFAST_TITLE = "Café da manhã no hotel";
/** O título do café no hotel em cada idioma (a viagem guarda o do idioma em que foi escrita). */
export const BREAKFAST_TITLES: Record<Locale, string> = { pt: BREAKFAST_TITLE, en: "Breakfast at the hotel" };
/** O item é o café no hotel, em qualquer idioma? */
export const isBreakfastTitle = (title: string) => Object.values(BREAKFAST_TITLES).includes(title);
/** Início do título do check-in gerado pelo código (igual em pt e en). */
export const CHECKIN_PREFIX = "Check-in:";
/** O título parece um check-in (o gerado ou um eco dele pelo modelo)? */
export const isCheckInTitle = (title: string) => title.trim().toLowerCase().startsWith(CHECKIN_PREFIX.toLowerCase());

/** O que as refeições dizem, por idioma (o português é o de sempre). */
const MEAL_TEXT = {
  pt: {
    like: (l: string) => `combina com seu interesse em ${l}`,
    veg: "compatível com preferência vegetariana",
    rating: (r: number, n?: number) => `nota ${r.toFixed(1).replace(".", ",")}${n ? ` (${n} avaliações)` : ""}`,
    walk: (label: string, min: number, anchor: string) => `${label} a ${min} min a pé de ${anchor}`,
    freeTitle: (anchor: string) => `Livre perto de ${anchor}`,
    freeNote: (label: string, anchor: string) => `${label} por conta de vocês, perto de ${anchor}.`,
    lunch: "Almoço",
    dinner: "Jantar",
    lodging: "hospedagem",
    breakfastNote: "Incluso na hospedagem.",
  },
  en: {
    like: (l: string) => `matches your interest in ${l}`,
    veg: "suits a vegetarian preference",
    rating: (r: number, n?: number) => `rated ${r.toFixed(1)}${n ? ` (${n} reviews)` : ""}`,
    walk: (label: string, min: number, anchor: string) => `${label} a ${min}-minute walk from ${anchor}`,
    freeTitle: (anchor: string) => `Free near ${anchor}`,
    freeNote: (label: string, anchor: string) => `${label} on your own, near ${anchor}.`,
    lunch: "Lunch",
    dinner: "Dinner",
    lodging: "the hotel",
    breakfastNote: "Included with the stay.",
  },
} satisfies Record<Locale, unknown>;
const LIKE_BOOST = 1.5;

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const VEG_RESTRICT_RE = /\b(vegan|vegano|vegana|vegetariano|vegetariana|vegetarian|sem carne)\b/;
const MEAT_HEAVY_RE = /\b(churrascaria|steakhouse|parrilla|bbq|grill|churrasco|espetinho)\b/;

/** Nota × log10(avaliações + 1); null sem nota ou sem avaliações (OSM). */
const score = (p: Place) => (p.rating !== undefined && p.reviews !== undefined ? p.rating * Math.log10(p.reviews + 1) : null);

/**
 * Comida a até 800 m, ainda não usada, da mais bem ranqueada para a pior; sem ranking, pela distância.
 * No jantar (`evening`), prefere `food` a café/mercado quando há opção no raio; aplica `food.likes` e `food.restrictions`.
 */
function rankNear(
  anchor: Place,
  food: Place[],
  usedIds: Set<string>,
  opts: { slot?: Item["slot"]; prefs?: TravelerProfile["food"] } = {},
): Place[] {
  const inRadius = food.filter((p) => !usedIds.has(p.id) && haversineM(anchor, p) <= MEAL_RADIUS_M);
  const candidates =
    opts.slot === "evening" && inRadius.some((p) => p.kind === "food")
      ? inRadius.filter((p) => p.kind === "food")
      : inRadius;

  const isVeg = opts.prefs?.restrictions?.some((r) => VEG_RESTRICT_RE.test(norm(r))) ?? false;
  const likes = (opts.prefs?.likes ?? []).map(norm).filter(Boolean);

  return candidates
    .map((p) => {
      const hay = norm(`${p.name} ${p.cuisine ?? ""}`);
      const restricted = isVeg && MEAT_HEAVY_RE.test(hay);
      const liked = likes.length > 0 && likes.some((l) => hay.includes(l));
      const base = score(p);
      return {
        p,
        restricted,
        liked,
        s: base !== null ? base + (liked ? LIKE_BOOST : 0) : null,
        d: haversineM(anchor, p),
      };
    })
    .sort((a, b) => {
      if (a.restricted !== b.restricted) return a.restricted ? 1 : -1;
      if (a.s !== null && b.s !== null) return b.s - a.s || a.d - b.d;
      if (a.s !== null) return -1;
      if (b.s !== null) return 1;
      if (a.liked !== b.liked) return a.liked ? -1 : 1;
      return a.d - b.d;
    })
    .map((x) => x.p);
}

const meal = (slot: Item["slot"], title: string, note: string, placeId: string | null): Item => ({
  slot,
  placeId,
  title,
  note,
  walkMinFromPrev: null,
  role: "meal",
});

/** O café da manhã no hotel (sem lugar), no idioma dado: o mesmo item que `assignMeals` põe no começo do dia. */
export const breakfastItem = (locale: Locale): Item => meal("morning", BREAKFAST_TITLES[locale], MEAL_TEXT[locale].breakfastNote, null);

const WALK_M_PER_MIN = 80;

function mealDescription(
  label: string,
  anchorTitle: string,
  anchor: Place,
  best: Place,
  prefs?: TravelerProfile["food"],
  locale: Locale = "pt",
): string {
  const T = MEAL_TEXT[locale];
  const walkMin = Math.max(1, Math.round(haversineM(anchor, best) / WALK_M_PER_MIN));
  const hay = norm(`${best.name} ${best.cuisine ?? ""}`);
  const matchedLike = prefs?.likes?.find((l) => {
    const nl = norm(l);
    return nl.length >= 2 && hay.includes(nl);
  });
  const isVeg = prefs?.restrictions?.some((r) => VEG_RESTRICT_RE.test(norm(r))) ?? false;
  const vegMatch = isVeg && !MEAT_HEAVY_RE.test(hay);
  const whyPart = matchedLike
    ? T.like(matchedLike)
    : vegMatch
      ? T.veg
      : "";
  const ratingText =
    best.rating !== undefined
      ? T.rating(best.rating, best.reviews)
      : "";
  const details = [whyPart, best.cuisine, ratingText, best.priceLevel].filter(Boolean).join(" · ");
  return `${T.walk(label, walkMin, anchorTitle)}${details ? ` — ${details}` : ""}.`;
}

/**
 * Encaixa as refeições do dia (código, sem modelo):
 * - café da manhã "no hotel" (sem lugar) no começo, quando incluso;
 * - almoço perto da âncora da manhã (ou da primeira âncora);
 * - jantar perto da última âncora (preferindo restaurantes);
 * - sem comida boa a até 800 m: "Livre perto de <âncora>", sem lugar.
 * Nunca repete um lugar de `usedIds` (que é atualizado) e nunca passa de 2 refeições com lugar no dia.
 * `near` é o índice da âncora no array final de itens.
 */
export function assignMeals(
  day: Day,
  places: Place[],
  food: Place[],
  usedIds: Set<string>,
  ctx: { breakfastIncluded: boolean; food?: TravelerProfile["food"]; stayPlace?: Place; locale?: Locale },
): Day {
  const locale = ctx.locale ?? "pt";
  const T = MEAL_TEXT[locale];
  const byId = new Map(places.map((p) => [p.id, p]));
  const anchors = day.items.filter((it) => it.role === "anchor" && it.placeId && byId.has(it.placeId));
  let placed = day.items.filter((it) => it.role === "meal" && it.placeId).length;

  const near = (anchor: Item, slot: Item["slot"], label: string) => {
    const at = byId.get(anchor.placeId!)!;
    const best = placed < MAX_PLACED_MEALS ? rankNear(at, food, usedIds, { slot, prefs: ctx.food })[0] : undefined;
    if (best) {
      usedIds.add(best.id);
      placed++;
      return { item: meal(slot, best.name, mealDescription(label, anchor.title, at, best, ctx.food, locale), best.id), anchor };
    }
    return { item: meal(slot, T.freeTitle(anchor.title), T.freeNote(label, anchor.title), null), anchor };
  };

  const lunchAnchor = anchors.find((it) => it.slot === "morning") ?? anchors[0];
  const lunch = lunchAnchor ? near(lunchAnchor, "lunch", T.lunch) : null;
  let dinner: { item: Item; anchor?: Item } | null = anchors.length ? near(anchors[anchors.length - 1], "evening", T.dinner) : null;

  // Em dia de deslocamento sem âncora, encaixa jantar real se houver restaurante perto da parada ou do hotel
  if (!dinner && day.type === "travel" && placed < MAX_PLACED_MEALS) {
    const stop = day.items.find((it) => it.role !== "meal" && it.placeId && byId.has(it.placeId));
    const refPlace = stop ? byId.get(stop.placeId!)! : ctx.stayPlace;
    const refLabel = stop ? stop.title : T.lodging;
    if (refPlace) {
      const best = rankNear(refPlace, food, usedIds, { slot: "evening", prefs: ctx.food })[0];
      if (best) {
        usedIds.add(best.id);
        placed++;
        dinner = { item: meal("evening", best.name, mealDescription(T.dinner, refLabel, refPlace, best, ctx.food, locale), best.id) };
      }
    }
  }

  // ordem do dia: café, manhã, almoço, tarde e fim de tarde, jantar, noite
  const before = (it: Item) => it.slot === "morning" || it.slot === "lunch";
  const items: Item[] = [
    ...(ctx.breakfastIncluded ? [breakfastItem(locale)] : []),
    ...day.items.filter(before),
    ...(lunch ? [lunch.item] : []),
    ...day.items.filter((it) => !before(it) && it.slot !== "evening"),
    ...(dinner ? [dinner.item] : []),
    ...day.items.filter((it) => it.slot === "evening"),
  ];
  for (const m of [lunch, dinner]) {
    if (!m?.anchor) continue;
    const idx = items.indexOf(m.anchor);
    if (idx >= 0) m.item.near = idx;
  }
  return { ...day, items };
}
