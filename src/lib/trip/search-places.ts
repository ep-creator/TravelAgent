import { z } from "zod";
import { findAttractions, findFood } from "@/lib/sources/attractions";
import { SearchBudget } from "@/lib/sources/serpapi";
import { haversineM, type LatLng, type Place } from "@/lib/tools/places";
import { isMealKind } from "./meals";
import type { Trip } from "./schema";
import { localeOrDefault } from "@/lib/i18n/locale";

export const PlaceSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
  day: z.coerce.number().int().min(1).max(14).optional(),
  kind: z.enum(["all", "food", "attraction"]).default("all"),
});

export type PlaceSearchKind = z.infer<typeof PlaceSearchQuerySchema>["kind"];

const DEFAULT_DEADLINE_MS = 8_000;
const MAX_RESULTS = 8;
const MAX_SEARCH_DIST_M = 45_000;

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

function resolveOrigin(trip: Trip, dayN?: number): { origin: LatLng; baseId?: string; baseName: string; usedIds: Set<string> } | null {
  const day = dayN !== undefined ? trip.days.find((d) => d.n === dayN) : trip.days[0];
  const usedIds = new Set(
    (day?.items ?? []).map((it) => it.placeId).filter((id): id is string => !!id),
  );
  const base = day?.base ? trip.frame?.bases.find((b) => b.id === day.base) : trip.frame?.bases[0];
  if (base) {
    const area = base.areas[base.chosenArea];
    const stay = base.chosenStay !== null ? area?.stays[base.chosenStay] : undefined;
    const origin =
      stay?.latitude !== undefined && stay?.longitude !== undefined
        ? { latitude: stay.latitude, longitude: stay.longitude }
        : area
          ? { latitude: area.latitude, longitude: area.longitude }
          : { latitude: base.latitude, longitude: base.longitude };
    return { origin, baseId: base.id, baseName: base.name, usedIds };
  }
  const dest = trip.profile.destination;
  if (dest) {
    return { origin: { latitude: dest.latitude, longitude: dest.longitude }, baseName: dest.name, usedIds };
  }
  return null;
}

const isFoodOrNightlife = (p: Place) => isMealKind(p.kind) || p.kind === "nightlife";

function matchesKind(p: Place, kind: PlaceSearchKind): boolean {
  if (kind === "food") return isFoodOrNightlife(p);
  if (kind === "attraction") return !isFoodOrNightlife(p);
  return true;
}

function matchScore(p: Place, tokens: string[]): number {
  const hay = norm(`${p.name} ${p.cuisine ?? ""}`);
  if (!tokens.length) return 0;
  let hits = 0;
  for (const t of tokens) if (hay.includes(t)) hits++;
  return hits;
}

const qualityScore = (p: Place) => (p.rating ?? 0) * Math.log10((p.reviews ?? 0) + 1);

/**
 * Busca lugares reais (catálogo da viagem + Google Maps / OpenStreetMap) perto da base do dia
 * para adicionar uma nova parada ao roteiro.
 */
export async function searchTripPlaces(opts: {
  trip: Trip;
  query: string;
  day?: number;
  kind?: PlaceSearchKind;
  fetchImpl?: typeof fetch;
  cacheDir?: string;
  usageFile?: string;
  deadlineMs?: number;
}): Promise<Place[]> {
  const kind = opts.kind ?? "all";
  const resolved = resolveOrigin(opts.trip, opts.day);
  if (!resolved) return [];

  const { origin, baseId, baseName, usedIds } = resolved;
  const tokens = norm(opts.query).split(/\s+/).filter((t) => t.length >= 2);
  const byId = new Map<string, Place>();

  // 1. Lugares já conhecidos na base que combinem com a busca e não estejam no dia
  for (const p of opts.trip.places) {
    if (usedIds.has(p.id) || !matchesKind(p, kind)) continue;
    if (baseId && p.baseId && p.baseId !== baseId) continue;
    const distanceM = haversineM(origin, p);
    if (distanceM > MAX_SEARCH_DIST_M) continue;
    if (matchScore(p, tokens) > 0) {
      byId.set(p.id, { ...p, distanceM });
    }
  }

  // 2. Busca ao vivo (comida primeiro quando kind === "all", pois usa 1 consulta; atrações usam até 2)
  const budget = new SearchBudget(kind === "all" ? 3 : 2);
  const deadline = Date.now() + (opts.deadlineMs ?? DEFAULT_DEADLINE_MS);
  const ctx = {
    budget,
    fetchImpl: opts.fetchImpl ?? fetch,
    cacheDir: opts.cacheDir,
    usageFile: opts.usageFile,
    overpassOpts: { deadline },
    locale: localeOrDefault(opts.trip.lang),
  };

  if (kind !== "attraction") {
    const foodRes = await findFood(
      { ...origin, radiusM: 3500, limit: 8, query: opts.query, kinds: ["food", "cafe", "nightlife"] },
      ctx,
    );
    for (const p of foodRes.places) {
      if (usedIds.has(p.id) || byId.has(p.id) || !matchesKind(p, kind)) continue;
      const distanceM = haversineM(origin, p);
      if (distanceM > MAX_SEARCH_DIST_M) continue;
      byId.set(p.id, {
        ...p,
        area: baseName,
        ...(baseId ? { baseId } : {}),
        distanceM,
      });
    }
  }

  if (kind !== "food") {
    const attrRes = await findAttractions(
      {
        base: baseName,
        ...origin,
        interests: [opts.query],
        avoid: opts.trip.profile.avoid ?? [],
        limit: 8,
      },
      ctx,
    );
    for (const p of attrRes.places) {
      if (usedIds.has(p.id) || byId.has(p.id) || !matchesKind(p, kind)) continue;
      const distanceM = haversineM(origin, p);
      if (distanceM > MAX_SEARCH_DIST_M) continue;
      byId.set(p.id, {
        ...p,
        area: baseName,
        ...(baseId ? { baseId } : {}),
        distanceM,
      });
    }
  }

  return [...byId.values()]
    .sort(
      (a, b) =>
        matchScore(b, tokens) - matchScore(a, tokens) ||
        qualityScore(b) - qualityScore(a) ||
        a.distanceM - b.distanceM,
    )
    .slice(0, MAX_RESULTS);
}
