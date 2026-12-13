import type { Place } from "@/lib/tools/places";
import type { Day, Trip } from "../schema";
import type { Locale } from "@/lib/i18n/locale";

export type DayInsight = {
  id: string;
  tone: "info" | "warn";
  title: string;
  detail: string;
  actionLabel: string;
  refinePrompt: string;
};

const OUTDOOR_KINDS = new Set<Place["kind"]>(["park", "viewpoint", "sight"]);

/**
 * Audita um dia do roteiro em busca de oportunidades práticas (deslocamento longo, carga horária alta,
 * risco de chuva em dia ao ar livre, ou jantar ausente). Devolve no máximo 2 sugestões por dia.
 */
export function analyzeDay(trip: Trip, day: Day, locale: Locale = "pt"): DayInsight[] {
  const found = analyzeDayPt(trip, day);
  return locale === "en" ? found.map((i) => toEnglish(i, trip, day)) : found;
}

/** As mesmas sugestões em inglês (o português é o texto de origem). */
function toEnglish(i: DayInsight, trip: Trip, day: Day): DayInsight {
  const walk = /Entre (.+) e (.+) dá ~(\d+) min/.exec(i.detail);
  switch (i.id) {
    case "long-hop":
      return {
        ...i,
        title: "Long hop in the day",
        detail: walk ? `Between ${walk[1]} and ${walk[2]} it's ~${walk[3]} min on foot; worth regrouping by neighborhood.` : i.detail,
        actionLabel: "Reorganize route",
        refinePrompt: walk
          ? `Reorganize this day's stops to cut the long hop between ${walk[1]} and ${walk[2]}, keeping everything in the same neighborhood or area.`
          : "Reorganize this day's stops to cut the long hops, keeping everything in the same neighborhood or area.",
      };
    case "thin-day":
      return {
        ...i,
        title: "Day light on details",
        detail: day.items.some((it) => it.role !== "meal" && it.placeId)
          ? "This day has only 1 stop on the map and no practical tip on timing or tickets."
          : "This day has no stops on the map or practical tips yet.",
        actionLabel: "Fill in with AI",
        refinePrompt: `Enrich Day ${day.n} with 2 to 3 real stops in the same area (using real places at the destination), practical tips on timing/tickets and nearby lunch and dinner suggestions.`,
      };
    case "heavy-day": {
      const hours = /Mais de (\d+) h/.exec(i.detail);
      const count = /^(\d+) passeios/.exec(i.detail);
      return {
        ...i,
        title: "Day too packed",
        detail: hours
          ? `Over ${hours[1]} h of visits planned; leaving some breathing room makes the day better.`
          : `${count?.[1] ?? "Many"} outings in one day can be tiring at a slow pace.`,
        actionLabel: "Make it lighter",
        refinePrompt: "Give this day a lighter pace, keeping only the 2 main stops and some breathing room.",
      };
    }
    case "rain-risk": {
      const pct = trip.climate ? Math.round(trip.climate.rainyDayShare * 10) * 10 : 0;
      return {
        ...i,
        title: "All-outdoor day",
        detail: `It usually rains on ~${pct}% of days this time of year; worth having an indoor option.`,
        actionLabel: "Rainy-day plan",
        refinePrompt: "Add at least one indoor alternative (museum, market or gallery) in case of rain on this day.",
      };
    }
    case "no-dinner":
      return {
        ...i,
        title: "Evening with no dinner suggestion",
        detail: "There's no place to have dinner near the day's last stops yet.",
        actionLabel: "Suggest dinner",
        refinePrompt: "Add a good real dinner suggestion in the same area as the day's last stop.",
      };
    default:
      return i;
  }
}

function analyzeDayPt(trip: Trip, day: Day): DayInsight[] {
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
      out.push({
        id: "long-hop",
        tone: "warn",
        title: "Deslocamento longo no dia",
        detail: `Entre ${worst.from} e ${worst.to} dá ~${worst.walkMin} min a pé — vale reagrupar por bairro.`,
        actionLabel: "Reorganizar rota",
        refinePrompt: `Reorganize as paradas deste dia para reduzir o deslocamento longo entre ${worst.from} e ${worst.to}, mantendo tudo no mesmo bairro ou região.`,
      });
    }
  }

  // 1b. Dia pouco detalhado (sem paradas no mapa ou apenas 1 parada sem dica prática)
  if (day.type !== "travel") {
    const nonMeal = day.items.filter((it) => it.role !== "meal");
    const placed = nonMeal.filter((it) => it.placeId);
    const hasTip = nonMeal.some((it) => Boolean(it.tip));
    if (placed.length === 0 || (placed.length <= 1 && !hasTip)) {
      out.push({
        id: "thin-day",
        tone: "warn",
        title: "Dia pouco detalhado",
        detail:
          placed.length === 0
            ? "Este dia ainda não tem paradas fixadas no mapa nem dicas práticas."
            : "Este dia tem apenas 1 parada no mapa e nenhuma dica prática de horário ou ingresso.",
        actionLabel: "Detalhar com IA",
        refinePrompt: `Enriqueça o Dia ${day.n} com 2 a 3 paradas reais na mesma região (usando lugares reais do destino), dicas práticas de horário/ingresso e sugestões de almoço e jantar por perto.`,
      });
    }
  }

  // 2. Dia sobrecarregado
  if (day.type === "normal") {
    const totalMin = day.items.reduce((sum, it) => sum + (it.durationMin ?? 0), 0);
    const activityCount = day.items.filter((it) => it.role !== "meal" && it.placeId).length;
    if (totalMin > 420 || (trip.profile.pacing === "slow" && activityCount >= 4)) {
      out.push({
        id: "heavy-day",
        tone: "warn",
        title: "Dia intenso demais",
        detail:
          totalMin > 420
            ? `Mais de ${Math.round(totalMin / 60)} h previstas em visitas — deixar um respiro deixa o dia melhor.`
            : `${activityCount} passeios no mesmo dia pode cansar para um ritmo tranquilo.`,
        actionLabel: "Deixar mais leve",
        refinePrompt: "Deixe este dia com um ritmo mais leve, mantendo apenas as 2 paradas principais e um período de respiro.",
      });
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
      out.push({
        id: "rain-risk",
        tone: "info",
        title: "Dia todo ao ar livre",
        detail: `Nesta época costuma chover em ~${pct}% dos dias — vale ter uma opção coberta.`,
        actionLabel: "Plano para chuva",
        refinePrompt: "Inclua ao menos uma alternativa coberta (museu, mercado ou galeria) para o caso de chuva neste dia.",
      });
    }
  }

  // 4. Sem jantar planejado em dia normal
  if (day.type === "normal" && day.items.length >= 2) {
    const hasDinner = day.items.some((it) => it.role === "meal" && it.slot === "evening");
    if (!hasDinner) {
      out.push({
        id: "no-dinner",
        tone: "info",
        title: "Noite sem sugestão de jantar",
        detail: "Ainda não há onde jantar perto das últimas paradas do dia.",
        actionLabel: "Sugerir jantar",
        refinePrompt: "Acrescente uma boa sugestão de jantar real na mesma região da última parada do dia.",
      });
    }
  }

  return out.slice(0, 2);
}
