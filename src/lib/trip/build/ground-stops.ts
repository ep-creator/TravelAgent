import type { Base } from "@/lib/frame/schema";
import type { Locale } from "@/lib/i18n/locale";
import { geocode } from "@/lib/tools/geocode";
import { haversineM, type Place } from "@/lib/tools/places";
import type { Day } from "../schema";
import { FREE_OR_MEAL_TITLE_RE, norm } from "./place-match";

const MAX_AUTO_GROUND_ITEMS = 8;
const AUTO_GROUND_DIST_M = 120_000;
const AUTO_GROUND_TIMEOUT_MS = 4_000;

/**
 * Tenta geocodificar até 8 paradas nomeadas sem placeId. O que achar entra direto em `days` (a parada ganha o lugar)
 * e em `byId` (o catálogo da viagem).
 */
export async function groundStops(o: {
  days: Day[];
  byId: Map<string, Place>;
  baseById: Map<string, Base>;
  fetchImpl: typeof fetch;
  locale: Locale;
  signal?: AbortSignal;
}): Promise<void> {
  const { days, byId, baseById, fetchImpl, locale, signal } = o;
  const candidates: Array<{ dayIdx: number; itemIdx: number; base: Base; title: string }> = [];
  const seenGeo = new Set<string>();
  for (const [dayIdx, d] of days.entries()) {
    if (d.type === "free") continue;
    const b = d.base ? baseById.get(d.base) : undefined;
    if (!b) continue;
    for (const [itemIdx, it] of d.items.entries()) {
      if (it.placeId || FREE_OR_MEAL_TITLE_RE.test(it.title) || it.title.trim().length < 3) continue;
      const key = `${b.id}|${norm(it.title)}`;
      if (seenGeo.has(key)) continue;
      seenGeo.add(key);
      candidates.push({ dayIdx, itemIdx, base: b, title: it.title });
      if (candidates.length >= MAX_AUTO_GROUND_ITEMS) break;
    }
    if (candidates.length >= MAX_AUTO_GROUND_ITEMS) break;
  }
  if (candidates.length) {
    const resolved = await Promise.allSettled(
      candidates.map(async (c) => {
        const timeout = new Promise<null>((r) => setTimeout(() => r(null), AUTO_GROUND_TIMEOUT_MS));
        const lookup = geocode({ query: c.title }, fetchImpl, locale, signal).then((res) => {
          if (!res.ok) return null;
          return res.candidates
            .map((cand) => ({ cand, d: haversineM(c.base, cand) }))
            .filter((x) => x.d <= AUTO_GROUND_DIST_M)
            .sort((a, b) => a.d - b.d)[0] ?? null;
        });
        return Promise.race([lookup, timeout]);
      }),
    );
    signal?.throwIfAborted();
    for (const [i, res] of resolved.entries()) {
      if (res.status !== "fulfilled" || !res.value) continue;
      const { cand, d } = res.value;
      const { dayIdx, itemIdx, base: b } = candidates[i];
      const placeId = `geo:${cand.id}`;
      if (!byId.has(placeId)) {
        byId.set(placeId, {
          id: placeId,
          name: candidates[i].title,
          kind: "sight",
          latitude: cand.latitude,
          longitude: cand.longitude,
          distanceM: Math.round(d),
          area: b.name,
          baseId: b.id,
          source: "osm",
        });
      }
      days[dayIdx].items[itemIdx] = { ...days[dayIdx].items[itemIdx], placeId };
      if (days[dayIdx].type === "normal" && !days[dayIdx].items.some((x) => x.placeId && x.role === "anchor")) {
        days[dayIdx].items[itemIdx] = { ...days[dayIdx].items[itemIdx], role: "anchor" };
      }
    }
  }
}
