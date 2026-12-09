import { z } from "zod";
import type { Lodging } from "../profile";
import { haversineM, searchOverpass, type SearchOptions } from "../tools/places";
import type { Range } from "../trip/schema";
import { parkingOf, satisfiesParking, type ParkingState } from "../trip/parking";
import { SearchBudget, serpSearch, type SerpResult, type Source } from "./serpapi";
import type { Locale } from "@/lib/i18n/locale";

export type Stay = {
  name: string;
  latitude?: number;
  longitude?: number;
  nightly?: Range;
  total?: Range;
  rating?: number;
  reviews?: number;
  amenities: string[];
  breakfast?: boolean;
  /** Estacionamento: no local, público a poucos passos, ou "none" (as comodidades dizem que não tem); ausente = não confirmado. */
  parking?: ParkingState;
  why?: string;
  link?: string;
  image?: string;
  source: Source;
};

export type StayQuery = {
  area: string;
  city: string;
  latitude: number;
  longitude: number;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  childrenAges: number[];
  type: Lodging["type"];
  breakfast?: "required" | "nice" | "no";
  /** Exigência de estacionamento (regra da viagem). */
  parking?: "onsite" | "nearby";
  currency: string;
  targetNightly: Range;
  /** Texto livre (ex.: nome do hotel) que substitui o bairro no termo de busca do Google. */
  query?: string;
  /** Quantas estadias devolver (padrão 3); a busca por nome pede mais, para não perder o hotel no corte. */
  limit?: number;
};

type Ctx = Omit<Parameters<typeof serpSearch>[1], "budget"> & {
  budget: SearchBudget;
  /** Prazo da reserva no OpenStreetMap (repassado a `searchOverpass`). */
  overpassOpts?: SearchOptions;
  /** Teto da consulta de estacionamentos perto (padrão PARKING_LOOKUP_CAP_MS; testes usam um menor). */
  parkingCapMs?: number;
};

export type StaysResult = {
  stays: Stay[];
  source: Source;
  fetchedAt?: string;
  note?: string;
  /** Por que o Google falhou (quando falhou). */
  reason?: Exclude<SerpResult, { ok: true }>["reason"];
};

const MAX_STAYS = 3;
/** Tolerância da diária em relação à faixa-alvo. */
const TOLERANCE = 0.3;
const OSM_RADIUS_M = 1000;
/** Termo que o Google Hotels entende para hostel e pousada; apartamento usa vacation_rentals, hotel fica sem termo. */
const TYPE_TERM: Record<Locale, Partial<Record<StayQuery["type"], string>>> = {
  pt: { hostel: "hostel", guesthouse: "pousada" },
  en: { hostel: "hostel", guesthouse: "guesthouse" },
};
/** Distância máxima de um estacionamento público para o hotel contar como "nearby". */
export const NEARBY_PARKING_M = 400;
/** Raio da consulta de estacionamentos em volta do centro do bairro. */
export const PARKING_SEARCH_RADIUS_M = 1500;
/** Teto da consulta de estacionamentos: ela corre junto com o Google e não pode segurar o prazo do esqueleto. */
export const PARKING_LOOKUP_CAP_MS = 5000;
const PARKING_FILTER = '["amenity"="parking"]["access"!~"^(private|no|customers|residents|permit|delivery|employees|staff)$"]';
const OSM_FILTER = '["tourism"~"^(hotel|guest_house|hostel|apartment)$"]';

const Property = z.object({
  name: z.string().min(1),
  gps_coordinates: z.object({ latitude: z.number(), longitude: z.number() }).partial().optional(),
  rate_per_night: z.object({ extracted_lowest: z.number().optional() }).optional(),
  total_rate: z.object({ extracted_lowest: z.number().optional() }).optional(),
  overall_rating: z.number().optional(),
  reviews: z.number().optional(),
  amenities: z.array(z.string()).optional(),
  link: z.string().optional(),
  images: z.array(z.object({ thumbnail: z.string().optional(), original_image: z.string().optional() })).optional(),
});
const Response = z.object({ properties: z.array(z.unknown()).optional() });

const point = (v: number | undefined): Range | undefined => (v === undefined ? undefined : { low: v, high: v });
const scaleRange = (r: Range | undefined, k: number): Range | undefined =>
  r === undefined ? undefined : { low: Math.round(r.low * k), high: Math.round(r.high * k) };
const firstImage = (images?: { thumbnail?: string; original_image?: string }[]): string | undefined => {
  for (const img of images ?? []) {
    const candidate = img.thumbnail ?? img.original_image;
    if (candidate && /^https?:\/\//.test(candidate)) return candidate;
  }
  return undefined;
};
const hasBreakfast = (amenities: string[]) => amenities.some((a) => /breakfast|café da manhã/i.test(a));
export { parkingOf, satisfiesParking };

type Lot = { latitude: number; longitude: number };

/** Estacionamentos públicos em volta do centro do bairro (uma consulta); null quando falha ou estoura o teto. Nunca lança. */
function parkingLots(q: StayQuery, capMs: number, fetchImpl?: typeof fetch, opts: SearchOptions = {}): Promise<Lot[] | null> {
  const now = opts.now ?? Date.now;
  const deadline = Math.min(opts.deadline ?? Infinity, now() + capMs);
  const lookup = (async () => {
    try {
      const r = await searchOverpass(
        { latitude: q.latitude, longitude: q.longitude, radiusM: PARKING_SEARCH_RADIUS_M, filters: [PARKING_FILTER], limit: 60 },
        fetchImpl,
        { ...opts, deadline },
      );
      if (!r.ok) return null;
      return r.elements.flatMap((el) => {
        const latitude = el.lat ?? el.center?.lat;
        const longitude = el.lon ?? el.center?.lon;
        return latitude === undefined || longitude === undefined ? [] : [{ latitude, longitude }];
      });
    } catch {
      return null; // nunca derruba a busca de hospedagem
    }
  })();
  // o prazo já aborta a tentativa; o relógio aqui garante o teto mesmo se o fetch ignorar o sinal
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), capMs);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([lookup, cap]).finally(() => clearTimeout(timer));
}

/** Hotel que a consulta pode mudar: sem estacionamento no local e com coordenadas. */
const canBeNearby = (s: Pick<Stay, "latitude" | "longitude" | "parking">) =>
  s.parking !== "onsite" && s.latitude !== undefined && s.longitude !== undefined;

/** Marca `parking: "nearby"` nos hotéis a até NEARBY_PARKING_M de um estacionamento público; sem lista (falha), nada muda. */
function markNearbyParking<T extends Pick<Stay, "latitude" | "longitude" | "parking">>(stays: T[], lots: Lot[] | null): T[] {
  if (!lots?.length) return stays;
  return stays.map((s) =>
    canBeNearby(s) && lots.some((l) => haversineM({ latitude: s.latitude!, longitude: s.longitude! }, l) <= NEARBY_PARKING_M)
      ? { ...s, parking: "nearby" as const }
      : s,
  );
}

const inRange = (r: Range | undefined, t: Range) => !!r && r.low >= t.low * (1 - TOLERANCE) && r.high <= t.high * (1 + TOLERANCE);
const score = (s: Stay) => (s.rating ?? 0) * Math.log10((s.reviews ?? 0) + 1);

function parseGoogle(data: unknown, rooms = 1): Stay[] {
  const parsed = Response.safeParse(data);
  if (!parsed.success) return [];
  const stays: Stay[] = [];
  for (const raw of parsed.data.properties ?? []) {
    const p = Property.safeParse(raw);
    if (!p.success) continue;
    const { gps_coordinates: gps, amenities = [] } = p.data;
    const image = firstImage(p.data.images);
    stays.push({
      name: p.data.name,
      ...(gps?.latitude !== undefined && gps.longitude !== undefined && { latitude: gps.latitude, longitude: gps.longitude }),
      nightly: scaleRange(point(p.data.rate_per_night?.extracted_lowest), rooms),
      total: scaleRange(point(p.data.total_rate?.extracted_lowest), rooms),
      rating: p.data.overall_rating,
      reviews: p.data.reviews,
      amenities,
      breakfast: hasBreakfast(amenities),
      ...(parkingOf(amenities) && { parking: parkingOf(amenities) }),
      link: p.data.link,
      ...(image && { image }),
      source: "google",
    });
  }
  return stays;
}

const BREAKFAST_NICE_BONUS = 0.35;
const OSM_TOURISM: Record<StayQuery["type"], string> = {
  hotel: "hotel",
  guesthouse: "guest_house",
  hostel: "hostel",
  apartment: "apartment",
};

const HOTEL_WHY_AMENITY_RULES: [RegExp, Record<Locale, string>][] = [
  [/parking|estacionamento/i, { pt: "estacionamento no local", en: "on-site parking" }],
  [/\bspa\b|sauna|wellness/i, { pt: "estrutura de spa", en: "spa facilities" }],
  [/pool|piscina/i, { pt: "piscina", en: "pool" }],
  [/kitchen|cozinha/i, { pt: "cozinha equipada", en: "equipped kitchen" }],
  [/free wi-?fi|wi-?fi gratuito/i, { pt: "Wi-Fi gratuito", en: "free Wi-Fi" }],
];

/** Os motivos de uma estadia, por idioma (o português é o de sempre). */
const WHY = {
  pt: {
    breakfastAsked: "com café da manhã incluso como pedido",
    breakfast: "café da manhã incluso",
    inRange: "dentro da sua faixa de diária",
    family: (n: number) => `prático para família (${n} pessoas)`,
    group: (n: number) => `comporta bem grupo de ${n} pessoas`,
    rating: (r: number, n: number | undefined) => `nota ${r.toFixed(1).replace(".", ",")} (${n} avaliações)`,
    location: "boa localização",
    inArea: (head: string, area: string) => `${head} em ${area}.`,
    osmNote: "Hotéis do OpenStreetMap; a diária é uma estimativa, sem preço do Google.",
    noneNote: "Não achei hospedagem para este bairro; a diária é uma estimativa.",
  },
  en: {
    breakfastAsked: "breakfast included, as requested",
    breakfast: "breakfast included",
    inRange: "within your nightly range",
    family: (n: number) => `practical for a family (${n} people)`,
    group: (n: number) => `fits a group of ${n} well`,
    rating: (r: number, n: number | undefined) => `rated ${r.toFixed(1)} (${n} reviews)`,
    location: "good location",
    inArea: (head: string, area: string) => `${head} in ${area}.`,
    osmNote: "Hotels from OpenStreetMap; the nightly rate is an estimate, with no Google price.",
    noneNote: "Couldn't find lodging in this neighborhood; the nightly rate is an estimate.",
  },
} satisfies Record<Locale, unknown>;

function justifyStay(s: Stay, q: StayQuery, locale: Locale): string {
  const T = WHY[locale];
  const parts: string[] = [];
  if (s.breakfast && (q.breakfast === "required" || q.breakfast === "nice")) parts.push(T.breakfastAsked);
  else if (s.breakfast) parts.push(T.breakfast);
  if (inRange(s.nightly, q.targetNightly)) parts.push(T.inRange);
  const groupSize = q.adults + q.children;
  if (q.children > 0) parts.push(T.family(groupSize));
  else if (groupSize >= 4) parts.push(T.group(groupSize));
  if (s.rating !== undefined && s.rating >= 4.2 && (s.reviews ?? 0) >= 50) {
    parts.push(T.rating(s.rating, s.reviews));
  }
  for (const [re, label] of HOTEL_WHY_AMENITY_RULES) {
    if (parts.length >= 3) break;
    // "No parking" também casa com /parking/: só cita estacionamento confirmado no local
    if (label.en === "on-site parking" && s.parking !== "onsite") continue;
    if (s.amenities.some((a) => re.test(a))) {
      parts.push(label[locale]);
      break;
    }
  }
  const head = parts.length ? parts.slice(0, 3).join(", ") : T.location;
  const cap = head.charAt(0).toUpperCase() + head.slice(1);
  return T.inArea(cap, q.area);
}

function pickBest(stays: Stay[], q: StayQuery, locale: Locale): Stay[] {
  let pool = stays;
  if (q.breakfast === "required") {
    const withBreakfast = stays.filter((s) => s.breakfast);
    if (withBreakfast.length) pool = withBreakfast;
  }
  if (q.parking) {
    const need = q.parking;
    const meeting = pool.filter((s) => satisfiesParking(s, need));
    if (meeting.length) pool = meeting;
  }
  const rank = (s: Stay) => score(s) + (q.breakfast === "nice" && s.breakfast ? BREAKFAST_NICE_BONUS : 0);
  // ninguém cumpre a regra: "não confirmado" vem antes de "confirmadamente não tem"
  const lacks = (s: Stay) => Number(!!q.parking && s.parking === "none");
  return [...pool]
    .sort(
      (a, b) =>
        lacks(a) - lacks(b) ||
        Number(!!b.nightly) - Number(!!a.nightly) ||
        Number(inRange(b.nightly, q.targetNightly)) - Number(inRange(a.nightly, q.targetNightly)) ||
        rank(b) - rank(a),
    )
    .slice(0, q.limit ?? MAX_STAYS)
    .map((s) => ({ ...s, why: justifyStay(s, q, locale) }));
}

async function osmStays(
  q: StayQuery,
  fetchImpl?: typeof fetch,
  opts?: SearchOptions,
  locale: Locale = "pt",
  lots?: Promise<Lot[] | null>,
): Promise<Stay[]> {
  const r = await searchOverpass(
    { latitude: q.latitude, longitude: q.longitude, radiusM: OSM_RADIUS_M, filters: [OSM_FILTER], limit: 50 },
    fetchImpl,
    opts,
  );
  if (!r.ok) return [];
  const seen = new Set<string>();
  const wantedTourism = OSM_TOURISM[q.type];
  const found: { stay: Stay; distanceM: number; typeMatch: number; quality: number }[] = [];
  for (const el of r.elements) {
    const name = el.tags?.["name:pt"] ?? el.tags?.name;
    const latitude = el.lat ?? el.center?.lat;
    const longitude = el.lon ?? el.center?.lon;
    if (!name || latitude === undefined || longitude === undefined || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const link = el.tags?.website ?? el.tags?.["contact:website"];
    const typeMatch = el.tags?.tourism === wantedTourism ? 1 : 0;
    const quality = (link ? 1 : 0) + (el.tags?.stars ? 1 : 0);
    found.push({
      stay: {
        name,
        latitude,
        longitude,
        nightly: { ...q.targetNightly },
        amenities: [],
        ...(link && { link }),
        source: "osm",
      },
      distanceM: haversineM(q, { latitude, longitude }),
      typeMatch,
      quality,
    });
  }
  if (lots && found.some((x) => canBeNearby(x.stay))) {
    const marked = markNearbyParking(
      found.map((x) => x.stay),
      await lots,
    );
    marked.forEach((s, i) => (found[i].stay = s));
  }
  const need = q.parking;
  const meets = (s: Stay) => (need && satisfiesParking(s, need) ? 1 : 0);
  return found
    .sort((a, b) => meets(b.stay) - meets(a.stay) || b.typeMatch - a.typeMatch || b.quality - a.quality || a.distanceM - b.distanceM)
    .slice(0, MAX_STAYS)
    .map((x) => ({ ...x.stay, why: justifyStay(x.stay, q, locale) }));
}

/** Hospedagem de um bairro: Google Hotels e, sem resultado, hotéis do OpenStreetMap com a diária-alvo. */
export async function findStays(q: StayQuery, ctx: Ctx): Promise<StaysResult> {
  const { overpassOpts, ...serpCtx } = ctx;
  const locale = ctx.locale ?? "pt";
  const multiRoom = q.type !== "apartment" && q.children === 0 && q.adults > 3;
  const rooms = multiRoom ? Math.ceil(q.adults / 2) : 1;

  // estacionamentos perto: só precisam do centro do bairro, então correm junto com o Google
  // (e servem também à reserva do OSM); ao sair, a consulta que ninguém esperou é cancelada
  const stopParking = new AbortController();
  const lots =
    q.parking === "nearby"
      ? parkingLots(q, ctx.parkingCapMs ?? PARKING_LOOKUP_CAP_MS, ctx.fetchImpl, {
          ...overpassOpts,
          signal: ctx.signal ? AbortSignal.any([ctx.signal, stopParking.signal]) : stopParking.signal,
        })
      : undefined;
  try {
    const res = await serpSearch(
      {
        engine: "google_hotels",
        q: [TYPE_TERM[locale][q.type], q.query ?? q.area, q.city].filter(Boolean).join(", "),
        check_in_date: q.checkIn,
        check_out_date: q.checkOut,
        adults: multiRoom ? 2 : q.adults,
        children: multiRoom ? 0 : q.children,
        currency: q.currency,
        hl: "pt-BR",
        gl: "br",
        ...(q.type === "apartment" && { vacation_rentals: true }),
        ...(!multiRoom && q.children > 0 && q.childrenAges.length > 0 && { children_ages: q.childrenAges.join(",") }),
      },
      serpCtx,
    );
    if (res.ok) {
      let parsed = parseGoogle(res.data, rooms);
      // só espera a consulta se ela puder mudar algum hotel
      if (lots && parsed.some(canBeNearby)) parsed = markNearbyParking(parsed, await lots);
      const stays = pickBest(parsed, q, locale);
      if (stays.length) return { stays, source: "google", fetchedAt: res.fetchedAt };
    }

    const reason = res.ok ? {} : { reason: res.reason };
    if (ctx.signal?.aborted) return { stays: [], source: "estimate", reason: "aborted" };
    const stays = await osmStays(q, ctx.fetchImpl, { ...overpassOpts, signal: ctx.signal }, locale, lots);
    if (stays.length) {
      return { stays, source: "osm", note: WHY[locale].osmNote, ...reason };
    }
    return { stays: [], source: "estimate", note: WHY[locale].noneNote, ...reason };
  } finally {
    stopParking.abort();
  }
}
