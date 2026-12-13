import type { Base } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import { findFood } from "@/lib/sources/attractions";
import type { LatLng, Place } from "@/lib/tools/places";
import type { Day } from "../schema";
import { groupAnchors, MAX_FOOD_RADIUS_M } from "./anchor-groups";
import type { SearchContext } from "./attraction-search";
import type { BuildText } from "./build.text";
import { isMealKind } from "./meals";
import type { SameCityBase } from "./place-match";

/** Lugares para comer por grupo de âncoras. */
const FOOD_LIMIT = 20;

type FoodTask = { base: Base; center: LatLng; radiusM: number; query?: string };

/** Onde buscar comida: perto das âncoras de cada base (até 3 grupos) ou, sem âncoras e com busca sobrando, perto da hospedagem. */
function foodTasksFor(bases: Base[], days: Day[], byId: Map<string, Place>, profile: TravelerProfile, searchesLeft: number, w: BuildText): FoodTask[] {
  const foodTasks: FoodTask[] = [];
  for (const b of bases) {
    const anchors = days
      .filter((d) => d.base === b.id)
      .flatMap((d) => d.items)
      .filter((it) => it.role === "anchor" && it.placeId)
      .map((it) => byId.get(it.placeId!)!);
    const prefFoodQuery = profile.food?.likes?.[0]
      ? w.foodQueryLike(profile.food.likes[0])
      : profile.food?.restrictions?.some((x) => /vegetari|vegan|sem carne|no meat/i.test(x))
        ? w.foodQueryVeg
        : undefined;
    const groups = groupAnchors(anchors);
    if (!groups.length && searchesLeft > 0) {
      const area = b.areas[b.chosenArea];
      const stay = b.chosenStay !== null ? area?.stays[b.chosenStay] : undefined;
      const center =
        stay?.latitude !== undefined && stay?.longitude !== undefined
          ? { latitude: stay.latitude, longitude: stay.longitude }
          : area
            ? { latitude: area.latitude, longitude: area.longitude }
            : { latitude: b.latitude, longitude: b.longitude };
      groups.push({ center, radiusM: MAX_FOOD_RADIUS_M });
    }
    for (const [gi, g] of groups.entries()) {
      foodTasks.push({
        base: b,
        center: g.center,
        radiusM: g.radiusM,
        ...(gi > 0 && prefFoodQuery ? { query: prefFoodQuery } : {}),
      });
    }
  }
  return foodTasks;
}

/**
 * Comida perto das âncoras dos dias, em lotes paralelos de 4. Os lugares novos entram também em `byId` (o catálogo da
 * viagem). `foodByBase` são as opções de cada base; `groupCount`, em quantos pontos se buscou.
 */
export async function searchFood(o: {
  bases: Base[];
  days: Day[];
  byId: Map<string, Place>;
  /** Ids do catálogo que a viagem já tinha. */
  catalogIds: Set<string>;
  profile: TravelerProfile;
  sameCityBase: SameCityBase;
  context: SearchContext;
  w: BuildText;
  signal?: AbortSignal;
}): Promise<{ foodByBase: Map<string, Place[]>; groupCount: number }> {
  const { bases, byId, catalogIds, sameCityBase, context, signal } = o;
  const foodByBase = new Map<string, Place[]>(bases.map((b) => [b.id, []]));
  const foodTasks = foodTasksFor(bases, o.days, byId, o.profile, context.budget.remaining, o.w);
  for (let s = 0; s < foodTasks.length; s += 4) {
    const batch = foodTasks.slice(s, s + 4);
    const results = await Promise.all(
      batch.map((t) =>
        findFood({ ...t.center, radiusM: t.radiusM, limit: FOOD_LIMIT, ...(t.query ? { query: t.query } : {}) }, context),
      ),
    );
    signal?.throwIfAborted();
    for (const [bi, r] of results.entries()) {
      const b = batch[bi].base;
      const found = foodByBase.get(b.id)!;
      for (const p of r.places) {
        const known = byId.get(p.id);
        if (known) {
          // restaurante do catálogo da viagem achado de novo perto destas âncoras volta a ser opção (os já usados ficam de fora)
          if (catalogIds.has(p.id) && isMealKind(known.kind) && sameCityBase(known.baseId, b.id) && !found.includes(known)) found.push(known);
          continue;
        }
        const place = { ...p, area: b.name, baseId: b.id };
        byId.set(p.id, place);
        found.push(place);
      }
    }
  }
  return { foodByBase, groupCount: foodTasks.length };
}
