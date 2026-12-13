import type { Place } from "@/lib/tools/places";
import type { Day, Trip } from "../schema";
import type { Locale } from "@/lib/i18n/locale";
import { INSIGHTS_TEXT, type InsightText } from "./insights.text";

export type DayInsight = InsightText & { id: string; tone: "info" | "warn" };

const OUTDOOR_KINDS = new Set<Place["kind"]>(["park", "viewpoint", "sight"]);

/**
 * Audita um dia do roteiro em busca de oportunidades práticas (deslocamento longo, carga horária alta,
 * risco de chuva em dia ao ar livre, ou jantar ausente). Devolve no máximo 2 sugestões por dia.
 */
export function analyzeDay(trip: Trip, day: Day, locale: Locale = "pt"): DayInsight[] {
  const text = INSIGHTS_TEXT[locale];
  const out: DayInsight[] = [];
  const byId = new Map(trip.places.map((p) => [p.id, p]));

  // 1. Pulo longo entre paradas consecutivas (> 30 min a pé)
  if (day.type !== "travel") {
    let worst: { walkMin: number; from: string; to: string } | null = null;
    let prevTitle: string | null = null;
    for (const it of day.items) {
      if (it.walkMinFromPrev != null && it.walkMinFromPrev > 30 && prevTitle) {
        if (!worst || it.walkMinFromPrev > worst.walkMin) {
          worst = { walkMin: it.walkMinFromPrev, from: prevTitle, to: it.title };
        }
      }
      if (it.placeId) prevTitle = it.title;
    }
    if (worst) {
      out.push({ id: "long-hop", tone: "warn", ...text.longHop(worst.from, worst.to, worst.walkMin) });
    }
  }

  // 1b. Dia pouco detalhado (sem paradas no mapa ou apenas 1 parada sem dica prática)
  if (day.type !== "travel") {
    const nonMeal = day.items.filter((it) => it.role !== "meal");
    const placed = nonMeal.filter((it) => it.placeId);
    const hasTip = nonMeal.some((it) => Boolean(it.tip));
    if (placed.length === 0 || (placed.length <= 1 && !hasTip)) {
      out.push({ id: "thin-day", tone: "warn", ...text.thinDay(day.n, placed.length > 0) });
    }
  }

  // 2. Dia sobrecarregado
  if (day.type === "normal") {
    const totalMin = day.items.reduce((sum, it) => sum + (it.durationMin ?? 0), 0);
    const activityCount = day.items.filter((it) => it.role !== "meal" && it.placeId).length;
    if (totalMin > 420 || (trip.profile.pacing === "slow" && activityCount >= 4)) {
      const heavy = totalMin > 420 ? text.heavyHours(Math.round(totalMin / 60)) : text.heavyCount(activityCount);
      out.push({ id: "heavy-day", tone: "warn", ...heavy });
    }
  }

  // 3. Risco de chuva sem plano coberto
  if (day.type === "normal" && trip.climate && trip.climate.rainyDayShare >= 0.45) {
    const placedPlaces = day.items
      .filter((it) => it.role !== "meal" && it.placeId)
      .map((it) => byId.get(it.placeId!))
      .filter((p): p is Place => !!p);
    const outdoorCount = placedPlaces.filter((p) => OUTDOOR_KINDS.has(p.kind)).length;
    const hasMuseum = placedPlaces.some((p) => p.kind === "museum");
    if (outdoorCount >= 2 && !hasMuseum) {
      const pct = Math.round(trip.climate.rainyDayShare * 10) * 10;
      out.push({ id: "rain-risk", tone: "info", ...text.rainRisk(pct) });
    }
  }

  // 4. Sem jantar planejado em dia normal
  if (day.type === "normal" && day.items.length >= 2) {
    const hasDinner = day.items.some((it) => it.role === "meal" && it.slot === "evening");
    if (!hasDinner) {
      out.push({ id: "no-dinner", tone: "info", ...text.noDinner() });
    }
  }

  return out.slice(0, 2);
}
