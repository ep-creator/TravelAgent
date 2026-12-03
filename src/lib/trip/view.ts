import type { MapPoint } from "@/lib/map/points";
import type { PlaceKind } from "@/lib/tools/places";
import type { Trip } from "./schema";

/** Pinos do dia: só paradas com lugar conhecido, numeradas na ordem em que acontecem. */
export function dayPoints(trip: Trip, n: number): MapPoint[] {
  const day = trip.days.find((d) => d.n === n);
  if (!day) return [];
  const byId = new Map(trip.places.map((p) => [p.id, p]));
  const points: MapPoint[] = [];
  for (const it of day.items) {
    const p = it.placeId ? byId.get(it.placeId) : undefined;
    if (p) points.push({ id: p.id, name: p.name, latitude: p.latitude, longitude: p.longitude, label: String(points.length + 1) });
  }
  return points;
}

const PARTY = { solo: "Para quem vai sozinho", couple: "Para um casal", friends: "Para um grupo de amigos", family: "Para a família" } as const;
const PACING = { slow: "sem pressa", balanced: "num ritmo equilibrado", intense: "aproveitando ao máximo" } as const;

export function tripSubtitle(trip: Trip): string {
  const p = trip.profile;
  const days = trip.days.length;
  const when = p.when?.month ? ` em ${p.when.month}` : "";
  const parts = [p.party ? PARTY[p.party.type] : null, `${days} ${days === 1 ? "dia" : "dias"}${when}`, p.pacing ? PACING[p.pacing] : null].filter(
    Boolean,
  ) as string[];
  const s = parts.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1) + ".";
}

export const KIND_LABEL: Record<PlaceKind, string> = {
  food: "Restaurante",
  cafe: "Café",
  sight: "Atração",
  museum: "Museu",
  park: "Parque",
  viewpoint: "Mirante",
  market: "Mercado",
  nightlife: "Bar",
};
