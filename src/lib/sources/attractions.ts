import { z } from "zod";
import { haversineM, searchPlaces, type Place, type PlaceKind, type SearchOptions } from "../tools/places";
import { SearchBudget, serpSearch, type Source } from "./serpapi";
import type { Locale } from "@/lib/i18n/locale";
import { localizeError } from "@/lib/i18n/api";

type Ctx = Omit<Parameters<typeof serpSearch>[1], "budget"> & {
  budget: SearchBudget;
  overpassOpts?: SearchOptions;
};

export type AttractionQuery = {
  base: string;
  latitude: number;
  longitude: number;
  interests: string[];
  avoid: string[];
  anchors?: string[];
  dayTrips?: string[];
  limit?: number;
};
export type FoodQuery = {
  latitude: number;
  longitude: number;
  radiusM: number;
  limit?: number;
  query?: string;
  kinds?: PlaceKind[];
};

const DEFAULT_ATTRACTIONS = 20;
const DEFAULT_FOOD = 6;
const MAX_EXTRA_QUERIES = 2;
const DEDUPE_M = 50;
const SAME_NAME_M = 300;
const OSM_RADIUS_M = 5000;
const MAX_ATTRACTION_DIST_M = 80_000;
const MIN_GOOGLE_BEFORE_OSM_TOPUP = 8;
const OSM_ATTRACTION_KINDS: PlaceKind[] = ["sight", "museum", "park", "viewpoint"];

const LocalResult = z.object({
  title: z.string().min(1),
  place_id: z.string().optional(),
  gps_coordinates: z.object({ latitude: z.number(), longitude: z.number() }),
  rating: z.number().optional(),
  reviews: z.number().optional(),
  price: z.string().optional(),
  type: z.string().optional(),
  types: z.array(z.string()).optional(),
  thumbnail: z.string().optional(),
  description: z.string().optional(),
  website: z.string().optional(),
  open_state: z.string().optional(),
  hours: z.string().optional(),
  operating_hours: z.record(z.string(), z.string()).optional(),
});
type Local = z.infer<typeof LocalResult>;
const Response = z.object({ local_results: z.array(z.unknown()).optional() });

// Os tipos vêm em inglês ou em pt-BR (hl=pt-BR). Fronteira de palavra própria: \b do JS ignora acentos.
const word = (terms: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms})(?![\\p{L}\\p{N}])`, "iu");
const FOOD_RE = word(
  "restaurants?|restaurantes?|pizz\\w*|food|comida|bakery|padaria|bar|pub|grill|churrascaria|lanchonete|sushi|ramen|izakaya|tapas|steakhouse|burger|hamburgueria|diner|bistro|trattoria|cafe|café|cafeteria|coffee|dessert|sorveteria|ice cream",
);
const CAFE_RE = word("cafe|café|cafeteria|coffee");
const NIGHTLIFE_RE = word("bars?|pubs?|brewery|cervejaria|cocktail|wine bar|nightclub|lounge");
const RESTAURANT_RE = word("restaurants?|restaurantes?");
// Feira e mercado não saem: são atração no Brasil.
const NOT_ATTRACTION_RE = word(
  "parking|estacionamento|car rental|locadora|hotel|hostel|pousada|hospedagem|lodging|resort|motel|loja|lojas|store|shop|shopping|mall|supermarket|supermercado|pharmacy|farmácia",
);

const NOISE_TITLE_RE =
  /\b(hotel|kempinski|hilton|marriott|hyatt|ibis|hostel|resort|pousada|lobby information|tourist info|information & shop|craft beer)\b/i;
const KEEP_HISTORIC_RE = /\b(museu|museum|pal[aá]cio|palace|castelo|castle)\b/i;

const typesOf = (r: Local) => [r.type, ...(r.types ?? [])].filter((t): t is string => !!t);
const isFood = (r: Local) => typesOf(r).some((t) => FOOD_RE.test(t));
/** Só o tipo principal exclui: um museu com "Gift shop" entre os secundários continua museu. Também barra hotéis/info/cidade pura no título. */
const isExcluded = (r: Local, baseName?: string) => {
  const main = r.type ?? r.types?.[0];
  if (main && (NOT_ATTRACTION_RE.test(main) || FOOD_RE.test(main))) return true;
  if (NOISE_TITLE_RE.test(r.title) && !KEEP_HISTORIC_RE.test(r.title)) return true;
  if (baseName) {
    const nt = norm(r.title);
    const nb = norm(baseName);
    if (nt && nb && nt === nb) return true;
  }
  return false;
};

const WEEKDAY_KEY_MAP: [RegExp, string, string, string][] = [
  [/^(?:mon|seg)/i, "mon", "seg", "Mon"],
  [/^(?:tue|ter)/i, "tue", "ter", "Tue"],
  [/^(?:wed|qua)/i, "wed", "qua", "Wed"],
  [/^(?:thu|qui)/i, "thu", "qui", "Thu"],
  [/^(?:fri|sex)/i, "fri", "sex", "Fri"],
  [/^(?:sat|s[aá]b)/i, "sat", "sáb", "Sat"],
  [/^(?:sun|dom)/i, "sun", "dom", "Sun"],
];

/** Textos que vão para os lugares e as notas, por idioma (o português é o de sempre). */
const TEXT = {
  pt: {
    term: "atrações turísticas",
    everyDay: (h: string) => `seg–dom ${h}`,
    closed: (range: string, days: string) => `${range} (fecha ${days})`,
    notFoundBecause: (base: string, why: string) => `Não achei atrações para ${base}: ${why}`,
    notFound: (base: string) => `Não achei atrações para ${base}.`,
    osmNote: "Atrações do OpenStreetMap, sem nota nem avaliações do Google.",
  },
  en: {
    term: "tourist attractions",
    everyDay: (h: string) => `Mon–Sun ${h}`,
    closed: (range: string, days: string) => `${range} (closed ${days})`,
    notFoundBecause: (base: string, why: string) => `Couldn't find attractions for ${base}: ${why}`,
    notFound: (base: string) => `Couldn't find attractions for ${base}.`,
    osmNote: "Attractions from OpenStreetMap, with no Google rating or reviews.",
  },
} satisfies Record<Locale, unknown>;

function parseOperatingHours(
  op?: Record<string, string>,
  fallbackHours?: string,
  locale: Locale = "pt",
): { openingHours?: string; closedDays?: string[] } {
  const T = TEXT[locale];
  const label = (m: (typeof WEEKDAY_KEY_MAP)[number]) => (locale === "en" ? m[3] : m[2]);
  if (!op || !Object.keys(op).length) {
    const clean = fallbackHours?.trim();
    return clean ? { openingHours: clean } : {};
  }
  const closedDays: string[] = [];
  const closedPt: string[] = [];
  const openHours: { label: string; value: string }[] = [];
  for (const [k, rawVal] of Object.entries(op)) {
    const val = rawVal.trim();
    const mapped = WEEKDAY_KEY_MAP.find(([re]) => re.test(k.trim()));
    if (/closed|fechado/i.test(val)) {
      if (mapped && !closedDays.includes(mapped[1])) {
        closedDays.push(mapped[1]);
        closedPt.push(label(mapped));
      }
    } else if (val && mapped) {
      openHours.push({ label: label(mapped), value: val });
    }
  }
  let openingHours: string | undefined;
  if (openHours.length) {
    const firstVal = openHours[0].value;
    const allSame = openHours.every((o) => o.value === firstVal);
    if (openHours.length === 7 && allSame) {
      openingHours = T.everyDay(firstVal);
    } else if (closedPt.length && openHours.length >= 2) {
      openingHours = T.closed(`${openHours[0].label}–${openHours[openHours.length - 1].label}`, closedPt.join(", "));
    } else {
      openingHours = `${openHours[0].label}–${openHours[openHours.length - 1].label} ${firstVal}`;
    }
  } else if (fallbackHours?.trim()) {
    openingHours = fallbackHours.trim();
  }
  return {
    ...(openingHours ? { openingHours } : {}),
    ...(closedDays.length ? { closedDays } : {}),
  };
}

function attractionKind(r: Local): PlaceKind {
  const t = typesOf(r).join(" | ");
  if (word("museum|museu|gallery|galeria").test(t)) return "museum";
  if (word("park|parque|garden|jardim").test(t)) return "park";
  if (word("viewpoint|scenic viewpoint|mirante|vista").test(t)) return "viewpoint";
  return "sight";
}

function toPlace(r: Local, kind: PlaceKind, from: { latitude: number; longitude: number }, locale: Locale = "pt"): Place {
  const { latitude, longitude } = r.gps_coordinates;
  const hrs = parseOperatingHours(r.operating_hours, r.hours, locale);
  return {
    id: `google:${r.place_id ?? `${latitude},${longitude}`}`,
    name: r.title,
    kind,
    latitude,
    longitude,
    distanceM: haversineM(from, { latitude, longitude }),
    ...(r.rating !== undefined && { rating: r.rating }),
    ...(r.reviews !== undefined && { reviews: r.reviews }),
    ...(r.price && { priceLevel: r.price }),
    ...(r.thumbnail && /^https?:\/\//.test(r.thumbnail) && { image: r.thumbnail }),
    ...(r.description?.trim() && { description: r.description.trim() }),
    ...(r.website && /^https?:\/\//.test(r.website) && { website: r.website }),
    ...(r.open_state?.trim() && { openState: r.open_state.trim() }),
    ...(hrs.openingHours && { openingHours: hrs.openingHours }),
    ...(hrs.closedDays && { closedDays: hrs.closedDays }),
    source: "google",
  };
}

function parseLocal(data: unknown): Local[] {
  const parsed = Response.safeParse(data);
  if (!parsed.success) return [];
  const out: Local[] = [];
  for (const raw of parsed.data.local_results ?? []) {
    const r = LocalResult.safeParse(raw);
    if (r.success) out.push(r.data);
  }
  return out;
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** Mantém o primeiro de cada grupo: lugares a menos de 50 m, ou de mesmo nome (normalizado, não vazio) a menos de 300 m. */
function dedupe(places: Place[]): Place[] {
  const kept: Place[] = [];
  for (const p of places) {
    const n = norm(p.name);
    const dup = kept.some((k) => {
      const d = haversineM(k, p);
      return d < DEDUPE_M || (n !== "" && norm(k.name) === n && d < SAME_NAME_M);
    });
    if (dup) continue;
    kept.push(p);
  }
  return kept;
}

const qualityScore = (p: Place) => (p.rating ?? 0) * Math.log10((p.reviews ?? 0) + 1);
const foodScore = qualityScore;

function scopeQuery(text: string, base: string): string {
  const b = base.trim();
  if (!b) return text;
  const nt = norm(text);
  const nb = norm(b);
  return nt.includes(nb) ? text : `${text} ${b}`;
}

async function googleQuery(q: string, zoom: number, at: { latitude: number; longitude: number }, ctx: Ctx) {
  return serpSearch(
    { engine: "google_maps", type: "search", q, ll: `@${at.latitude},${at.longitude},${zoom}z`, hl: "pt-BR" },
    ctx,
  );
}

export async function findAttractions(
  q: AttractionQuery,
  ctx: Ctx,
): Promise<{ places: Place[]; source: Source; note?: string }> {
  const limit = q.limit ?? DEFAULT_ATTRACTIONS;
  const locale = ctx.locale ?? "pt";
  const T = TEXT[locale];
  const rawTerms = [T.term, ...q.interests.filter(Boolean).slice(0, MAX_EXTRA_QUERIES)];
  const queries: string[] = [];
  const seenQ = new Set<string>();
  const pushQuery = (term: string) => {
    const scoped = scopeQuery(term.trim(), q.base);
    const key = norm(scoped);
    if (!key || seenQ.has(key)) return false;
    seenQ.add(key);
    queries.push(scoped);
    return true;
  };
  for (const t of rawTerms) pushQuery(t);

  let addedAnchors = 0;
  for (const anchor of (q.anchors ?? []).filter(Boolean)) {
    if (addedAnchors >= 2) break;
    if (pushQuery(anchor)) addedAnchors++;
  }
  let addedDayTrips = 0;
  for (const trip of (q.dayTrips ?? []).filter(Boolean)) {
    if (addedDayTrips >= 2) break;
    if (pushQuery(trip)) addedDayTrips++;
  }
  // q.avoid fica sem uso por ora: evitar coisas é com o prompt da planejadora.

  const found: Place[] = [];
  for (const text of queries) {
    const res = await googleQuery(text, 13, q, ctx);
    if (!res.ok) {
      if (res.reason === "budget" || res.reason === "quota" || res.reason === "no-key") break;
      continue;
    }
    for (const r of parseLocal(res.data)) {
      if (isExcluded(r, q.base)) continue;
      if (haversineM(q, r.gps_coordinates) > MAX_ATTRACTION_DIST_M) continue;
      found.push(toPlace(r, attractionKind(r), q, locale));
    }
  }
  const google = dedupe(
    found.sort((a, b) => qualityScore(b) - qualityScore(a) || (b.reviews ?? 0) - (a.reviews ?? 0)),
  ).slice(0, limit);
  const topupTarget = Math.min(limit, MIN_GOOGLE_BEFORE_OSM_TOPUP);
  if (google.length >= topupTarget) return { places: google, source: "google" };

  const osm = await searchPlaces(
    { latitude: q.latitude, longitude: q.longitude, radiusM: OSM_RADIUS_M, kinds: OSM_ATTRACTION_KINDS, limit: 60 },
    ctx.fetchImpl,
    ctx.overpassOpts,
  );
  if (!osm.ok) {
    if (google.length) return { places: google, source: "google" };
    return { places: [], source: "estimate", note: T.notFoundBecause(q.base, localizeError(osm.error, locale)) };
  }
  const osmRanked = osm.places
    .map((p) => ({ ...p, source: "osm" as const }))
    .sort((a, b) => Number(!!b.wikidata) - Number(!!a.wikidata) || a.distanceM - b.distanceM);
  const places = dedupe([...google, ...osmRanked]).slice(0, limit);
  if (google.length) return { places, source: "google" };
  if (!places.length) return { places: [], source: "estimate", note: T.notFound(q.base) };
  return { places, source: "osm", note: T.osmNote };
}

function foodPlaceKind(r: Local, allowedKinds?: PlaceKind[]): PlaceKind {
  const ts = typesOf(r);
  if (allowedKinds?.includes("nightlife") && ts.some((t) => NIGHTLIFE_RE.test(t)) && !ts.some((t) => RESTAURANT_RE.test(t))) {
    return "nightlife";
  }
  if (ts.some((t) => CAFE_RE.test(t)) && !ts.some((t) => RESTAURANT_RE.test(t))) return "cafe";
  return "food";
}

export async function findFood(q: FoodQuery, ctx: Ctx): Promise<{ places: Place[]; source: Source }> {
  const limit = q.limit ?? DEFAULT_FOOD;
  const searchQuery = q.query?.trim() || (ctx.locale === "en" ? "restaurants" : "restaurantes");
  const osmKinds: PlaceKind[] = q.kinds?.length ? q.kinds : ["food", "cafe"];
  const maxDistM = Math.max(q.radiusM * 2, 5_000);
  const res = await googleQuery(searchQuery, 16, q, ctx);
  if (res.ok) {
    const places = parseLocal(res.data)
      .filter((r) => isFood(r) && haversineM(q, r.gps_coordinates) <= maxDistM)
      .map((r) => toPlace(r, foodPlaceKind(r, q.kinds), q, ctx.locale))
      .sort((a, b) => foodScore(b) - foodScore(a) || (b.reviews ?? 0) - (a.reviews ?? 0));
    const seen = new Set<string>();
    const unique = places.filter((p) => !seen.has(p.id) && !!seen.add(p.id)).slice(0, limit);
    if (unique.length) return { places: unique, source: "google" };
  }

  const osm = await searchPlaces(
    { latitude: q.latitude, longitude: q.longitude, radiusM: q.radiusM, kinds: osmKinds, limit },
    ctx.fetchImpl,
    ctx.overpassOpts,
  );
  if (!osm.ok || !osm.places.length) return { places: [], source: "estimate" };
  return { places: osm.places.map((p) => ({ ...p, source: "osm" as const })), source: "osm" };
}
