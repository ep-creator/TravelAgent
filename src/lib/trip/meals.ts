import type { TravelerProfile } from "@/lib/profile";
import { haversineM, type Place, type PlaceKind } from "@/lib/tools/places";
import type { Day, Item } from "./schema";

/** Tipos de lugar que são refeição (não contam como atração; a troca de refeição só oferece estes). */
export const MEAL_KINDS: readonly PlaceKind[] = ["food", "cafe", "market"];
export const isMealKind = (kind: PlaceKind) => MEAL_KINDS.includes(kind);

/** Raio em volta da âncora em que a refeição deve ficar. */
export const MEAL_RADIUS_M = 800;
/** Refeições com lugar por dia (o café no hotel não tem lugar). */
const MAX_PLACED_MEALS = 2;
export const BREAKFAST_TITLE = "Café da manhã no hotel";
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

const WALK_M_PER_MIN = 80;

function mealDescription(
  label: string,
  anchorTitle: string,
  anchor: Place,
  best: Place,
  prefs?: TravelerProfile["food"],
): string {
  const walkMin = Math.max(1, Math.round(haversineM(anchor, best) / WALK_M_PER_MIN));
  const hay = norm(`${best.name} ${best.cuisine ?? ""}`);
  const matchedLike = prefs?.likes?.find((l) => {
    const nl = norm(l);
    return nl.length >= 2 && hay.includes(nl);
  });
  const isVeg = prefs?.restrictions?.some((r) => VEG_RESTRICT_RE.test(norm(r))) ?? false;
  const vegMatch = isVeg && !MEAT_HEAVY_RE.test(hay);
  const whyPart = matchedLike
    ? `combina com seu interesse em ${matchedLike}`
    : vegMatch
      ? "compatível com preferência vegetariana"
      : "";
  const ratingText =
    best.rating !== undefined
      ? `nota ${best.rating.toFixed(1).replace(".", ",")}${best.reviews ? ` (${best.reviews} avaliações)` : ""}`
      : "";
  const details = [whyPart, best.cuisine, ratingText, best.priceLevel].filter(Boolean).join(" · ");
  return `${label} a ${walkMin} min a pé de ${anchorTitle}${details ? ` — ${details}` : ""}.`;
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
  ctx: { breakfastIncluded: boolean; food?: TravelerProfile["food"]; stayPlace?: Place },
): Day {
  const byId = new Map(places.map((p) => [p.id, p]));
  const anchors = day.items.filter((it) => it.role === "anchor" && it.placeId && byId.has(it.placeId));
  let placed = day.items.filter((it) => it.role === "meal" && it.placeId).length;

  const near = (anchor: Item, slot: Item["slot"], label: string) => {
    const at = byId.get(anchor.placeId!)!;
    const best = placed < MAX_PLACED_MEALS ? rankNear(at, food, usedIds, { slot, prefs: ctx.food })[0] : undefined;
    if (best) {
      usedIds.add(best.id);
      placed++;
      return { item: meal(slot, best.name, mealDescription(label, anchor.title, at, best, ctx.food), best.id), anchor };
    }
    return { item: meal(slot, `Livre perto de ${anchor.title}`, `${label} por conta de vocês, perto de ${anchor.title}.`, null), anchor };
  };

  const lunchAnchor = anchors.find((it) => it.slot === "morning") ?? anchors[0];
  const lunch = lunchAnchor ? near(lunchAnchor, "lunch", "Almoço") : null;
  let dinner: { item: Item; anchor?: Item } | null = anchors.length ? near(anchors[anchors.length - 1], "evening", "Jantar") : null;

  // Em dia de deslocamento sem âncora, encaixa jantar real se houver restaurante perto da parada ou do hotel
  if (!dinner && day.type === "travel" && placed < MAX_PLACED_MEALS) {
    const stop = day.items.find((it) => it.role !== "meal" && it.placeId && byId.has(it.placeId));
    const refPlace = stop ? byId.get(stop.placeId!)! : ctx.stayPlace;
    const refLabel = stop ? stop.title : "hospedagem";
    if (refPlace) {
      const best = rankNear(refPlace, food, usedIds, { slot: "evening", prefs: ctx.food })[0];
      if (best) {
        usedIds.add(best.id);
        placed++;
        dinner = { item: meal("evening", best.name, mealDescription("Jantar", refLabel, refPlace, best, ctx.food), best.id) };
      }
    }
  }

  // ordem do dia: café, manhã, almoço, tarde e fim de tarde, jantar, noite
  const before = (it: Item) => it.slot === "morning" || it.slot === "lunch";
  const items: Item[] = [
    ...(ctx.breakfastIncluded ? [meal("morning", BREAKFAST_TITLE, "Incluso na hospedagem.", null)] : []),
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
