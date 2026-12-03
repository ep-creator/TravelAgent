import { haversineM } from "@/lib/tools/places";

export type LngLat = [number, number];

const OSRM_BASE = "https://router.project-osrm.org/route/v1/driving";
const MAX_ROAD_LEG_M = 1_200_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_CACHE_ENTRIES = 100;

const legCache = new Map<string, LngLat[]>();

function roundKey(p: LngLat): string {
  return `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
}

function setCached(key: string, coords: LngLat[]) {
  if (legCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = legCache.keys().next().value;
    if (oldest) legCache.delete(oldest);
  }
  legCache.set(key, coords);
}

/** Limpa o cache em memória de rotas (apenas para testes). */
export function clearRoadRouteCache(): void {
  legCache.clear();
}

async function fetchLeg(a: LngLat, b: LngLat, fetchImpl: typeof fetch): Promise<LngLat[]> {
  const distM = haversineM({ latitude: a[1], longitude: a[0] }, { latitude: b[1], longitude: b[0] });
  if (distM > MAX_ROAD_LEG_M) return [a, b];

  const key = `${roundKey(a)}->${roundKey(b)}`;
  const cached = legCache.get(key);
  if (cached) return cached;

  const url = `${OSRM_BASE}/${a[0]},${a[1]};${b[0]},${b[1]}?overview=simplified&geometries=geojson`;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) return [a, b];
    const body = (await res.json()) as {
      code?: string;
      routes?: { geometry?: { coordinates?: unknown[] } }[];
    };
    const raw = body.routes?.[0]?.geometry?.coordinates;
    if (!Array.isArray(raw) || raw.length < 2) return [a, b];
    const coords = raw.filter(
      (c): c is LngLat =>
        Array.isArray(c) &&
        c.length >= 2 &&
        typeof c[0] === "number" &&
        Number.isFinite(c[0]) &&
        typeof c[1] === "number" &&
        Number.isFinite(c[1]),
    );
    if (coords.length < 2) return [a, b];
    setCached(key, coords);
    return coords;
  } catch {
    return [a, b];
  }
}

/**
 * Busca a geometria rodoviária real (via OSRM) ligando waypoints `[lng, lat]` consecutivos.
 * Trechos > 1.200 km ou falhas de rede degradam silenciosamente para linha reta entre as bases.
 */
export async function fetchRoadRoute(waypoints: LngLat[], fetchImpl: typeof fetch = fetch): Promise<LngLat[]> {
  if (waypoints.length < 2) return waypoints;
  const legs = await Promise.all(waypoints.slice(0, -1).map((a, i) => fetchLeg(a, waypoints[i + 1], fetchImpl)));
  const stitched: LngLat[] = [];
  for (const leg of legs) {
    for (const pt of leg) {
      const prev = stitched[stitched.length - 1];
      if (prev && prev[0] === pt[0] && prev[1] === pt[1]) continue;
      stitched.push(pt);
    }
  }
  return stitched.length >= 2 ? stitched : waypoints;
}
