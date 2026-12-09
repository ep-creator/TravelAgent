import { addDays, checkInDates } from "@/lib/frame/build";
import { ADJUST_SEARCH_LIMIT, baseIndex, FrameChangeError } from "@/lib/frame/adjust";
import { fold } from "@/lib/frame/rules";
import type { Base, TripFrame } from "@/lib/frame/schema";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { SearchBudget } from "@/lib/sources/serpapi";
import { findStays, type Stay, type StayQuery } from "@/lib/sources/stays";
import { haversineM } from "@/lib/tools/places";
import { geocode } from "@/lib/tools/geocode";
import type { Trip } from "../schema";
import { parkingNeed } from "../traveler-rules";
import type { OpContext } from "./apply";
import { TripOpError } from "./ops";

const TEXT = {
  pt: {
    aborted: "Operação cancelada.",
    noFrame: "Esta viagem não tem esqueleto para ajustar.",
    noArea: (base: string) => `A base ${base} não tem bairro escolhido para receber o hotel.`,
    notFound: (name: string, base: string) => `Não achei o hotel "${name}" em ${base}.`,
  },
  en: {
    aborted: "Operation cancelled.",
    noFrame: "This trip has no outline to adjust.",
    noArea: (base: string) => `The base ${base} has no chosen neighborhood to hold the hotel.`,
    notFound: (name: string, base: string) => `I couldn't find the hotel "${name}" in ${base}.`,
  },
} satisfies Record<Locale, unknown>;

/** Quantos resultados do Google a busca por nome olha (a busca comum corta em 3 por nota e preço). */
const NAME_SEARCH_LIMIT = 20;

/** Distância máxima do hotel achado até a base; mais longe é homônimo de outra cidade. */
const MAX_FROM_BASE_M = 50_000;
/** Limite da consulta do geocódigo (GeocodeInputSchema). */
const GEOCODE_QUERY_MAX = 120;

/** Sem coordenadas não dá para checar, então passa. */
function nearBase(base: Base, p: { latitude?: number; longitude?: number }): boolean {
  if (p.latitude === undefined || p.longitude === undefined) return true;
  return haversineM(base, { latitude: p.latitude, longitude: p.longitude }) <= MAX_FROM_BASE_M;
}

/** O melhor resultado para o nome pedido: igual > contém o pedido > contido no pedido (nome ≥ 4 letras e ≥ 60% do pedido). */
function bestByName(stays: Stay[], wanted: string): Stay | undefined {
  const rank = (s: Stay): number => {
    const n = fold(s.name);
    if (n === wanted) return 3;
    if (n.includes(wanted)) return 2;
    if (wanted.includes(n) && n.length >= 4 && n.length >= wanted.length * 0.6) return 1;
    return 0;
  };
  let best: Stay | undefined;
  let bestRank = 0;
  for (const s of stays) {
    const r = rank(s);
    if (r > bestRank) {
      best = s;
      bestRank = r;
    }
  }
  return best;
}

/** Os textos de esqueleto no idioma da viagem. */
export const frameText = (trip: Trip) => TEXT[localeOrDefault(trip.lang)];

/** O esqueleto da viagem; sem ele, TripOpError. */
export function requireFrame(trip: Trip): TripFrame {
  if (!trip.frame) throw new TripOpError(frameText(trip).noFrame);
  return trip.frame;
}

/** Base do esqueleto por id ou nome (como o ajuste do esqueleto); inexistente → TripOpError com as bases válidas. */
export function resolveBase(trip: Trip, ref: string): { base: Base; index: number } {
  const frame = requireFrame(trip);
  try {
    const index = baseIndex(frame, ref);
    return { base: frame.bases[index], index };
  } catch (e) {
    if (e instanceof FrameChangeError) throw new TripOpError(e.message);
    throw e;
  }
}

/** A busca de hospedagem de uma base: datas reais, grupo, tipo, café e estacionamento exigido (do carro e das regras). */
function stayQuery(trip: Trip, base: Base, index: number, extra: Partial<StayQuery> = {}): StayQuery {
  const frame = requireFrame(trip);
  const nights = frame.bases.map((b) => b.nights);
  const checkIn = checkInDates(frame.dates.start, nights)[index];
  const area = base.areas[base.chosenArea];
  const parking = parkingNeed(trip.profile, base, frame.car.perBase[base.id]?.use ?? false);
  return {
    area: area?.name ?? base.name,
    city: base.name,
    latitude: area?.latitude ?? base.latitude,
    longitude: area?.longitude ?? base.longitude,
    checkIn,
    checkOut: addDays(checkIn, base.nights),
    adults: frame.people.adults,
    children: frame.people.children,
    childrenAges: frame.people.childrenAges,
    type: trip.profile.lodging?.type ?? "hotel",
    breakfast: trip.profile.lodging?.breakfast,
    ...(parking && { parking }),
    currency: frame.currency,
    targetNightly: frame.estimates.nightly,
    ...extra,
  };
}

const serpCtx = (trip: Trip, ctx: OpContext) => ({
  budget: new SearchBudget(ADJUST_SEARCH_LIMIT),
  fetchImpl: ctx.fetchImpl,
  cacheDir: ctx.cacheDir,
  usageFile: ctx.usageFile,
  signal: ctx.signal,
  locale: localeOrDefault(trip.lang),
});

/** Hotéis para a base (só lê; não altera a viagem). `query` troca o bairro por um texto livre. */
export async function searchHotels(trip: Trip, q: { base: string; query?: string }, ctx: OpContext): Promise<Stay[]> {
  const { base, index } = resolveBase(trip, q.base);
  const res = await findStays(stayQuery(trip, base, index, q.query ? { query: q.query } : {}), serpCtx(trip, ctx));
  return res.stays;
}

/**
 * O hotel pelo nome, perto da base: Google Hotels (o resultado cujo nome dobrado contém o pedido ou está contido nele);
 * sem resultado, o geocódigo de "nome, base" vira uma estadia estimada com coordenadas; nada → TripOpError.
 * A busca não filtra por café nem estacionamento: quem pede o hotel pelo nome o quer, mesmo sem eles.
 */
export async function findHotelByName(trip: Trip, baseId: string, name: string, ctx: OpContext): Promise<Stay> {
  const { base, index } = resolveBase(trip, baseId);
  const wanted = fold(name);
  const q = stayQuery(trip, base, index, { query: name, limit: NAME_SEARCH_LIMIT });
  const res = await findStays({ ...q, breakfast: undefined, parking: undefined }, serpCtx(trip, ctx));
  const hit = bestByName(res.stays.filter((st) => nearBase(base, st)), wanted);
  if (hit) return hit;

  // o geocódigo é o último recurso: parar antes dele se a operação foi cancelada
  if (ctx.signal?.aborted) throw new TripOpError(frameText(trip).aborted);
  const suffix = `, ${base.name}`;
  const query = `${name.slice(0, Math.max(1, GEOCODE_QUERY_MAX - suffix.length)).trim()}${suffix}`.slice(0, GEOCODE_QUERY_MAX);
  let place;
  try {
    const geo = await geocode({ query }, ctx.fetchImpl, localeOrDefault(trip.lang));
    place = geo.ok ? geo.candidates.find((c) => nearBase(base, c)) : undefined;
  } catch {
    place = undefined; // geocódigo lançando ou devolvendo lixo = não achou
  }
  if (place) return { name, latitude: place.latitude, longitude: place.longitude, amenities: [], source: "estimate" };
  throw new TripOpError(frameText(trip).notFound(name, base.name));
}
