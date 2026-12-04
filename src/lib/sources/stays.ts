import { z } from "zod";
import type { Lodging } from "../profile";
import { haversineM, searchOverpass, type SearchOptions } from "../tools/places";
import type { Range } from "../trip/schema";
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
  currency: string;
  targetNightly: Range;
};

type Ctx = Omit<Parameters<typeof serpSearch>[1], "budget"> & {
  budget: SearchBudget;
  /** Prazo da reserva no OpenStreetMap (repassado a `searchOverpass`). */
  overpassOpts?: SearchOptions;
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
  const rank = (s: Stay) => score(s) + (q.breakfast === "nice" && s.breakfast ? BREAKFAST_NICE_BONUS : 0);
  return [...pool]
    .sort(
      (a, b) =>
        Number(!!b.nightly) - Number(!!a.nightly) ||
        Number(inRange(b.nightly, q.targetNightly)) - Number(inRange(a.nightly, q.targetNightly)) ||
        rank(b) - rank(a),
    )
    .slice(0, MAX_STAYS)
    .map((s) => ({ ...s, why: justifyStay(s, q, locale) }));
}

async function osmStays(q: StayQuery, fetchImpl?: typeof fetch, opts?: SearchOptions, locale: Locale = "pt"): Promise<Stay[]> {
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
  return found
    .sort((a, b) => b.typeMatch - a.typeMatch || b.quality - a.quality || a.distanceM - b.distanceM)
    .slice(0, MAX_STAYS)
    .map((x) => ({ ...x.stay, why: justifyStay(x.stay, q, locale) }));
}

/** Hospedagem de um bairro: Google Hotels e, sem resultado, hotéis do OpenStreetMap com a diária-alvo. */
export async function findStays(q: StayQuery, ctx: Ctx): Promise<StaysResult> {
  const { overpassOpts, ...serpCtx } = ctx;
  const locale = ctx.locale ?? "pt";
  const multiRoom = q.type !== "apartment" && q.children === 0 && q.adults > 3;
  const rooms = multiRoom ? Math.ceil(q.adults / 2) : 1;

  const res = await serpSearch(
    {
      engine: "google_hotels",
      q: [TYPE_TERM[locale][q.type], q.area, q.city].filter(Boolean).join(", "),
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
    const stays = pickBest(parseGoogle(res.data, rooms), q, locale);
    if (stays.length) return { stays, source: "google", fetchedAt: res.fetchedAt };
  }

  const reason = res.ok ? {} : { reason: res.reason };
  if (ctx.signal?.aborted) return { stays: [], source: "estimate", reason: "aborted" };
  const stays = await osmStays(q, ctx.fetchImpl, { ...overpassOpts, signal: ctx.signal }, locale);
  if (stays.length) {
    return { stays, source: "osm", note: WHY[locale].osmNote, ...reason };
  }
  return { stays: [], source: "estimate", note: WHY[locale].noneNote, ...reason };
}
