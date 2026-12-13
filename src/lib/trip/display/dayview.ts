import type { Base, TripFrame } from "@/lib/frame/schema";
import type { MapPoint } from "@/lib/map/points";
import type { Stay } from "@/lib/sources/stays";
import type { Day, DayType, Trip } from "../schema";
import { dayPoints } from "./view";
import type { Locale } from "@/lib/i18n/locale";

export type DayBadge = "Bate-volta" | "Deslocamento" | "Livre";

/** Dia normal não tem selo. */
const BADGE: Partial<Record<DayType, DayBadge>> = { daytrip: "Bate-volta", travel: "Deslocamento", free: "Livre" };
const BADGE_EN: Record<DayBadge, string> = { "Bate-volta": "Day trip", Deslocamento: "Travel day", Livre: "Free day" };

/** O selo do dia no idioma da tela. */
export function badgeLabel(type: DayType, locale: Locale = "pt"): string | undefined {
  const b = BADGE[type];
  return b && (locale === "en" ? BADGE_EN[b] : b);
}

/** O bairro e o hotel escolhidos numa base (o hotel pode não existir: base sem estadia escolhida). */
export function chosenOf(base: Base): { area?: Base["areas"][number]; stay?: Stay } {
  const area = base.areas[base.chosenArea];
  const stay = base.chosenStay != null ? area?.stays[base.chosenStay] : undefined;
  return { area, stay };
}

const baseOf = (frame: TripFrame | undefined, day: Day): Base | undefined =>
  day.base ? frame?.bases.find((b) => b.id === day.base) : undefined;

/** Cabeçalho do dia: base, hotel escolhido e selo do tipo. Viagem sem esqueleto: {}. */
export function dayHeader(trip: Trip, day: Day): { base?: string; stay?: string; badge?: DayBadge } {
  if (!trip.frame) return {};
  const base = baseOf(trip.frame, day);
  const stay = base ? chosenOf(base).stay?.name : undefined;
  const badge = day.type ? BADGE[day.type] : undefined;
  return { ...(base && { base: base.name }), ...(stay && { stay }), ...(badge && { badge }) };
}

/** Pinos do dia (como `dayPoints`), com o hotel escolhido, quando tem coordenadas, no começo e no fim do traçado. */
export function dayMapPoints(trip: Trip, day: Day): MapPoint[] {
  const points = dayPoints(trip, day.n);
  const base = baseOf(trip.frame, day);
  const stay = base ? chosenOf(base).stay : undefined;
  if (stay?.latitude == null || stay.longitude == null) return points;
  const hotel: MapPoint = { id: "stay", name: stay.name, latitude: stay.latitude, longitude: stay.longitude, label: "H" };
  return points.length ? [hotel, ...points, hotel] : [hotel];
}

/** Tempo sugerido no lugar: "~45 min", "~2 h", "~1 h 30". */
export function formatDuration(min: number, _locale: Locale = "pt"): string {
  void _locale;
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `~${m} min`;
  return m ? `~${h} h ${String(m).padStart(2, "0")}` : `~${h} h`;
}

/**
 * Refeição que não vem logo depois da sua âncora (`near`): "perto de <âncora>", para a pessoa saber onde ela fica.
 * A ordem dos itens não muda (o Trocar usa os índices). Nos outros casos, null.
 */
export function mealNote(day: Day, index: number, locale: Locale = "pt"): string | null {
  const it = day.items[index];
  if (it?.role !== "meal" || it.near == null || it.near === index - 1) return null;
  const anchor = day.items[it.near];
  return anchor ? (locale === "en" ? `near ${anchor.title}` : `perto de ${anchor.title}`) : null;
}

export const WALK_COMFORT_MAX_MIN = 22;

export type LegGuidance = {
  mode: "walk" | "transit";
  walkMin: number;
  transitMin?: number;
  label: string;
};

/** Converte minutos a pé em orientação realista: até 22 min vai a pé; acima disso recomenda transporte. */
export function legGuidance(walkMin: number, locale: Locale = "pt"): LegGuidance {
  const en = locale === "en";
  if (walkMin <= WALK_COMFORT_MAX_MIN) {
    return { mode: "walk", walkMin, label: en ? `${walkMin} min walk from the previous stop` : `${walkMin} min a pé da parada anterior` };
  }
  const transitMin = Math.max(8, Math.round(walkMin / 3.2));
  const label = en ? `~${transitMin} min by transit (${walkMin} min walk)` : `~${transitMin} min de transporte (${walkMin} min a pé)`;
  return { mode: "transit", walkMin, transitMin, label };
}

/** Resumo de mobilidade do dia no cabeçalho da linha do tempo. */
export function dayMobilitySummary(day: Day, locale: Locale = "pt"): string {
  const legs = day.items.map((it) => it.walkMinFromPrev).filter((m): m is number => m != null && m > 0);
  if (locale === "en") {
    if (!legs.length) return "Stops close together";
    const walk = legs.filter((m) => m <= WALK_COMFORT_MAX_MIN);
    const transit = legs.length - walk.length;
    const sum = walk.reduce((s, m) => s + m, 0);
    const legsLabel = `${transit} ${transit === 1 ? "transit leg" : "transit legs"}`;
    if (!transit) return `About ${sum} min walking between stops`;
    if (!walk.length) return `${legsLabel} between stops`;
    return `About ${sum} min walking · ${legsLabel}`;
  }
  if (!legs.length) return "Paradas próximas";
  const walkLegs = legs.filter((m) => m <= WALK_COMFORT_MAX_MIN);
  const transitLegs = legs.length - walkLegs.length;
  const walkSum = walkLegs.reduce((sum, m) => sum + m, 0);
  const transitLabel = `${transitLegs} ${transitLegs === 1 ? "trecho de transporte" : "trechos de transporte"}`;
  if (!transitLegs) return `Cerca de ${walkSum} min a pé entre as paradas`;
  if (!walkLegs.length) return `${transitLegs} ${transitLegs === 1 ? "deslocamento de transporte" : "deslocamentos de transporte"} entre as paradas`;
  return `Cerca de ${walkSum} min a pé · ${transitLabel}`;
}
