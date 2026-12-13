import { haversineM, type LatLng } from "@/lib/tools/places";
import { MEAL_RADIUS_M } from "./meals";

/** Âncoras a até 1,5 km do centro de um grupo entram nele; cada grupo gera 1 busca de comida. */
export const FOOD_GROUP_M = 1500;
const MAX_FOOD_GROUPS = 3;
/** Teto do raio da busca de comida de um grupo de âncoras. */
export const MAX_FOOD_RADIUS_M = 3000;

type Group = { center: LatLng; members: LatLng[] };
export type AnchorGroup = { center: LatLng; radiusM: number };

/**
 * Agrupa âncoras próximas: entra no grupo quem está a até 1,5 km do centro (que vira a média dos membros).
 * No máximo 3 grupos; as demais entram à força no mais próximo, sem mover o centro.
 * Raio da busca de comida = maior distância do centro a um membro + 800 m, até 3 km.
 */
export function groupAnchors(points: LatLng[]): AnchorGroup[] {
  const groups: Group[] = [];
  const centerOf = (ms: LatLng[]) => ({
    latitude: ms.reduce((s, m) => s + m.latitude, 0) / ms.length,
    longitude: ms.reduce((s, m) => s + m.longitude, 0) / ms.length,
  });
  for (const p of points) {
    const nearest = groups.map((g) => ({ g, d: haversineM(g.center, p) })).sort((a, b) => a.d - b.d)[0];
    if (nearest && nearest.d <= FOOD_GROUP_M) {
      nearest.g.members.push(p);
      nearest.g.center = centerOf(nearest.g.members);
    } else if (nearest && groups.length >= MAX_FOOD_GROUPS) {
      nearest.g.members.push(p);
    } else {
      groups.push({ center: { latitude: p.latitude, longitude: p.longitude }, members: [p] });
    }
  }
  return groups.map((g) => ({
    center: g.center,
    radiusM: Math.min(MAX_FOOD_RADIUS_M, Math.max(...g.members.map((m) => haversineM(g.center, m))) + MEAL_RADIUS_M),
  }));
}
