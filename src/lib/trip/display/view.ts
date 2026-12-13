import type { MapPoint } from "@/lib/map/points";
import type { PlaceKind } from "@/lib/tools/places";
import { tripStage, type Trip } from "../schema";
import type { Locale } from "@/lib/i18n/locale";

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

const PARTY_EN = { solo: "For a solo traveler", couple: "For a couple", friends: "For a group of friends", family: "For the family" } as const;
const PACING_EN = { slow: "at a slow pace", balanced: "at a balanced pace", intense: "making the most of it" } as const;

/**
 * Uma frase sobre a viagem. Pronta: os dias do roteiro montado. Rascunho (sem dias ainda): os dias pedidos no
 * perfil; sem eles, a frase fica sem a parte dos dias (e pode ficar vazia: a lista mostra só o selo).
 */
export function tripSubtitle(trip: Trip, locale: Locale = "pt"): string {
  const p = trip.profile;
  const days = tripStage(trip) === "ready" ? trip.days.length : p.when?.days;
  const en = locale === "en";
  const month = p.when?.month ? (en ? `in ${p.when.month}` : `em ${p.when.month}`) : "";
  const count = days === undefined ? "" : en ? `${days} ${days === 1 ? "day" : "days"}` : `${days} ${days === 1 ? "dia" : "dias"}`;
  const when = [count, month].filter(Boolean).join(" ");
  const parts = [p.party ? (en ? PARTY_EN : PARTY)[p.party.type] : null, when || null, p.pacing ? (en ? PACING_EN : PACING)[p.pacing] : null].filter(
    Boolean,
  ) as string[];
  if (!parts.length) return "";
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

const KIND_LABEL_EN: Record<PlaceKind, string> = {
  food: "Restaurant",
  cafe: "Cafe",
  sight: "Attraction",
  museum: "Museum",
  park: "Park",
  viewpoint: "Viewpoint",
  market: "Market",
  nightlife: "Bar",
};

/** O tipo do lugar no idioma pedido. */
export const kindLabel = (kind: PlaceKind, locale: Locale = "pt") => (locale === "en" ? KIND_LABEL_EN : KIND_LABEL)[kind];
