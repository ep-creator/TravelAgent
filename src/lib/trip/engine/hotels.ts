import { addDays, checkInDates } from "@/lib/frame/build";
import { ADJUST_SEARCH_LIMIT } from "@/lib/frame/adjust";
import { FrameChangeError } from "@/lib/frame/adjust/context";
import { baseIndex } from "@/lib/frame/adjust/pick";
import { fold } from "@/lib/text";
import type { Base, TripFrame } from "@/lib/frame/schema";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { SearchBudget } from "@/lib/sources/serpapi";
import { findStays, type Stay, type StayQuery } from "@/lib/sources/stays";
import { haversineM } from "@/lib/tools/places";
import { geocode } from "@/lib/tools/geocode";
import type { Trip } from "../schema";
import { parkingNeed } from "../rules/traveler-rules";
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

/** Palavras de ligação (pt, en, it, es, fr): não distinguem um hotel de outro. */
const FILLER_WORDS = new Set(["and", "e", "de", "da", "do", "di", "del", "la", "le", "the"]);
/** Palavras genéricas de hospedagem: "Hotel Ibis" e "ibis" são o mesmo pedido. */
const LODGING_WORDS = new Set(["hotel", "hostel", "pousada", "guesthouse", "inn", "resort", "apartments"]);

/** As palavras de um nome: dobrado (sem acento, minúsculo) e sem pontuação. */
const nameWords = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean);

/**
 * Compara nomes por palavras inteiras, sem ordem: tira ligações, palavras genéricas de hospedagem e o nome da cidade
 * da base, e exige que toda palavra pedida que sobrou esteja no nome do candidato. Devolve quantas palavras o candidato
 * tem a mais (0 = o mesmo conjunto) ou -1 se falta alguma. Pedido sem palavra distintiva ("Hotel", "Pousada", "Hotel
 * Lisboa" em Lisboa) não casa com nada: devolve null.
 */
function nameMatcher(wanted: string, city: string): ((candidate: string) => number) | null {
  const cityWords = new Set(nameWords(city));
  const strict = (s: string) => new Set(nameWords(s).filter((w) => !FILLER_WORDS.has(w) && !LODGING_WORDS.has(w) && !cityWords.has(w)));
  const want = strict(wanted);
  if (!want.size) return null;
  return (candidate) => {
    const have = strict(candidate);
    for (const w of want) if (!have.has(w)) return -1;
    return have.size - want.size;
  };
}

/** O candidato que casa com o nome pedido e tem menos palavras a mais (o mesmo conjunto vence); empate: o primeiro. */
function bestByName<T extends { name: string }>(items: T[], match: (name: string) => number): T | undefined {
  let best: T | undefined;
  let bestExtra = Infinity;
  for (const it of items) {
    const extra = match(it.name);
    if (extra >= 0 && extra < bestExtra) {
      best = it;
      bestExtra = extra;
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
  // o teto de cada busca, somado ao de quem chama (o turno da conversa): vale o menor
  budget: new SearchBudget(ADJUST_SEARCH_LIMIT, ctx.budget),
  fetchImpl: ctx.fetchImpl,
  cacheDir: ctx.cacheDir,
  usageFile: ctx.usageFile,
  signal: ctx.signal,
  locale: localeOrDefault(trip.lang),
});

/**
 * Hotéis para a base (só lê; não altera a viagem). `query` troca o bairro por um texto livre. Só devolve o que o
 * `pinHotel` aceitaria pelo mesmo nome: perto da base (até 50 km) e com nome que distingue o hotel (não só "Hotel" ou
 * a cidade). Assim, todo hotel oferecido na tela pode ser fixado.
 */
export async function searchHotels(trip: Trip, q: { base: string; query?: string }, ctx: OpContext): Promise<Stay[]> {
  const { base, index } = resolveBase(trip, q.base);
  const res = await findStays(stayQuery(trip, base, index, q.query ? { query: q.query } : {}), serpCtx(trip, ctx));
  return res.stays.filter((st) => nearBase(base, st) && nameMatcher(st.name, base.name) !== null);
}

/**
 * O hotel pelo nome, perto da base (até 50 km). O nome casa por palavras inteiras, sem ordem: ligações, palavras genéricas
 * (hotel, pousada…) e a cidade da base não contam, e toda palavra pedida que sobra tem de estar no nome achado; vence o
 * mesmo conjunto de palavras, depois o com menos palavras a mais. Primeiro no Google Hotels; sem resultado que case, o
 * geocódigo de "nome, base" (com o mesmo teste de nome) vira uma estadia estimada com o nome e as coordenadas achados;
 * nada → TripOpError (pedido sem palavra distintiva falha antes de buscar). A busca não filtra por café nem estacionamento: quem pede o hotel pelo nome o quer, mesmo sem eles.
 */
export async function findHotelByName(trip: Trip, baseId: string, name: string, ctx: OpContext): Promise<Stay> {
  const { base, index } = resolveBase(trip, baseId);
  const match = nameMatcher(name, base.name);
  // pedido só com palavras genéricas ou o nome da cidade ("Hotel", "Pousada"): nada a casar, sem gastar busca
  if (!match) throw new TripOpError(frameText(trip).notFound(name, base.name));
  const q = stayQuery(trip, base, index, { query: name, limit: NAME_SEARCH_LIMIT });
  const res = await findStays({ ...q, breakfast: undefined, parking: undefined }, serpCtx(trip, ctx));
  const hit = bestByName(res.stays.filter((st) => nearBase(base, st)), match);
  if (hit) return hit;

  // o geocódigo é o último recurso: parar antes dele se a operação foi cancelada
  if (ctx.signal?.aborted) throw new TripOpError(frameText(trip).aborted);
  const suffix = `, ${base.name}`;
  const query = `${name.slice(0, Math.max(1, GEOCODE_QUERY_MAX - suffix.length)).trim()}${suffix}`.slice(0, GEOCODE_QUERY_MAX);
  let place;
  try {
    const geo = await geocode({ query }, ctx.fetchImpl, localeOrDefault(trip.lang), ctx.signal);
    place = geo.ok ? bestByName(geo.candidates.filter((c) => nearBase(base, c)), match) : undefined;
  } catch {
    place = undefined; // geocódigo lançando ou devolvendo lixo = não achou
  }
  // cancelado durante o geocódigo: não é "não achei o hotel"
  if (ctx.signal?.aborted) throw new TripOpError(frameText(trip).aborted);
  if (place) return { name: place.name, latitude: place.latitude, longitude: place.longitude, amenities: [], source: "estimate" };
  throw new TripOpError(frameText(trip).notFound(name, base.name));
}
