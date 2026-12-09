import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { findAttractions, findFood } from "@/lib/sources/attractions";
import { SearchBudget } from "@/lib/sources/serpapi";
import { haversineM, type LatLng, type Place, type PlaceKind } from "@/lib/tools/places";
import { buildBrief } from "./brief";
import { withWalkTimes } from "./build";
import { currencyOf, orderRange } from "./budget";
import { isCheckInTitle } from "./meals";
import { DAY_TYPES, RangeSchema, SLOTS, type Day, type Item, type Trip } from "./schema";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";

export class RefineError extends Error {}

const PLACES_DEADLINE_MS = 12_000;
const REFINE_SEARCH_BUDGET = 4;
const MAX_CANDIDATES_PER_BASE = 45;

export const RefineRequestSchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("day"),
    day: z.number().int().min(1).max(14),
    instruction: z.string().trim().min(2).max(400),
  }),
  z.object({
    scope: z.literal("trip"),
    instruction: z.string().trim().min(2).max(400),
  }),
]);

export type RefineRequest = z.infer<typeof RefineRequestSchema>;

export const RefineOutputSchema = z.object({
  summary: z.string().min(1).describe("1 a 2 frases em português explicando o que mudou"),
  days: z.array(
    z.object({
      n: z.number().int(),
      type: z.enum(DAY_TYPES),
      title: z.string().min(1),
      summary: z.string(),
      items: z.array(
        z.object({
          slot: z.enum(SLOTS),
          placeId: z.string().nullable(),
          title: z.string().min(1),
          note: z.string(),
          role: z.enum(["anchor", "secondary", "meal"]),
          durationMin: z.number().int().min(5).max(720).nullable(),
          tip: z.string().nullable(),
          price: RangeSchema.nullable(),
        }),
      ),
    }),
  ),
});

type BaseTarget = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  stayLabel: string;
  origin: LatLng;
};

function baseTargetsFor(trip: Trip, targetDays: Day[]): BaseTarget[] {
  const T = REFINE_TEXT[localeOrDefault(trip.lang)];
  const baseIds = [...new Set(targetDays.map((d) => d.base).filter((b): b is string => !!b))];
  const targets: BaseTarget[] = [];
  for (const id of baseIds) {
    const b = trip.frame?.bases.find((x) => x.id === id);
    if (!b) continue;
    const area = b.areas[b.chosenArea];
    const stay = b.chosenStay !== null ? area?.stays[b.chosenStay] : undefined;
    const origin: LatLng =
      stay?.latitude !== undefined && stay?.longitude !== undefined
        ? { latitude: stay.latitude, longitude: stay.longitude }
        : area
          ? { latitude: area.latitude, longitude: area.longitude }
          : { latitude: b.latitude, longitude: b.longitude };
    // sem o nome do hotel: o modelo o repetiria como parada (as distâncias já partem da hospedagem)
    const stayLabel = area ? T.area(area.name) : b.name;
    targets.push({ id: b.id, name: b.name, latitude: b.latitude, longitude: b.longitude, stayLabel, origin });
  }
  if (!targets.length && trip.profile.destination) {
    const d = trip.profile.destination;
    targets.push({
      id: "dest",
      name: d.name,
      latitude: d.latitude,
      longitude: d.longitude,
      stayLabel: d.name,
      origin: { latitude: d.latitude, longitude: d.longitude },
    });
  }
  return targets;
}

/** Os textos do ajuste, no idioma da viagem (o português é o de sempre; mude os dois juntos). */
const REFINE_TEXT = {
  pt: {
    area: (n: string) => `bairro ${n}`,
    rating: (r: number, n?: number) => ` | nota ${r}${n !== undefined ? ` (${n})` : ""}`,
    fromLodging: "da hospedagem",
    baseHeader: (name: string, id: string, stay: string) => `### ${name} (${id}) — hospedagem: ${stay}`,
    noPool: "(sem novos lugares; use tempo livre ou os já listados)",
    climate: (hi: number, lo: number, rain: number) => `máximas ~${hi} °C, mínimas ~${lo} °C, chuva em ${rain}% dos dias`,
    unknown: "desconhecido",
    avoid: (list: string) => `\nEvitar estritamente: ${list}.`,
    noDay: (n: number) => `Dia ${n} não existe no roteiro.`,
    noDays: "O roteiro não tem dias.",
    prompt: (o: { scope: string; instruction: string; brief: string; avoidLine: string; climateLine: string; currency: string; current: string; blocks: string; days: number }) =>
      `Você está ajustando o roteiro de uma viagem já criada para atender a um pedido específico do viajante.
Pedido do viajante (${o.scope}): "${o.instruction}".

Dossiê do viajante:
${o.brief}${o.avoidLine}
Clima típico: ${o.climateLine}
Moeda: ${o.currency}

Dia(s) atuais para ajustar (mantenha o número "n" de cada dia):
${o.current}

Lugares reais disponíveis por base (atrações, restaurantes, cafés e bares). Use SOMENTE ids exatos desta lista (ou placeId null para tempo livre):
${o.blocks}

Regras:
- Devolva exatamente os mesmos ${o.days} dia(s), com os mesmos "n".
- Aplique o pedido do viajante com inteligência: mantenha o que já faz sentido e troque, reordene ou acrescente paradas/refeições para deixar o dia coerente geograficamente e memorável.
- Use "meal" para refeições (almoço, jantar, café) e "anchor"/"secondary" para passeios. Não repita o mesmo placeId entre dias.
- Escreva "note" (1 a 2 frases vivas ligadas ao perfil e ao pedido) e "tip" prática (melhor horário, reserva, vista, caminhada) em português do Brasil.
- Não escreva o nome do hotel nem fale de check-in nos textos: o código cuida da hospedagem.
- Em "summary", resuma em 1 ou 2 frases o que foi ajustado.`,
    scopeDay: (n: number) => `Dia ${n}`,
    scopeTrip: "viagem inteira",
  },
  en: {
    area: (n: string) => `neighborhood ${n}`,
    rating: (r: number, n?: number) => ` | rated ${r}${n !== undefined ? ` (${n})` : ""}`,
    fromLodging: "from the lodging",
    baseHeader: (name: string, id: string, stay: string) => `### ${name} (${id}) — lodging: ${stay}`,
    noPool: "(no new places; use free time or the ones already listed)",
    climate: (hi: number, lo: number, rain: number) => `highs ~${hi} °C, lows ~${lo} °C, rain on ${rain}% of days`,
    unknown: "unknown",
    avoid: (list: string) => `\nStrictly avoid: ${list}.`,
    noDay: (n: number) => `Day ${n} isn't in the itinerary.`,
    noDays: "The itinerary has no days.",
    prompt: (o: { scope: string; instruction: string; brief: string; avoidLine: string; climateLine: string; currency: string; current: string; blocks: string; days: number }) =>
      `You are adjusting the itinerary of an existing trip to meet a specific request from the traveler.
Traveler's request (${o.scope}): "${o.instruction}".

Traveler dossier:
${o.brief}${o.avoidLine}
Typical weather: ${o.climateLine}
Currency: ${o.currency}

Current day(s) to adjust (keep each day's "n"):
${o.current}

Real places available per base (attractions, restaurants, cafes and bars). Use ONLY exact ids from this list (or placeId null for free time):
${o.blocks}

Rules:
- Return exactly the same ${o.days} day(s), with the same "n".
- Apply the traveler's request intelligently: keep what already makes sense and swap, reorder or add stops/meals so the day is geographically coherent and memorable.
- Use "meal" for meals (lunch, dinner, coffee) and "anchor"/"secondary" for outings. Don't repeat the same placeId across days.
- Write "note" (1 to 2 lively sentences tied to the profile and the request) and a practical "tip" (best time, booking, view, walk) in English.
- Don't write the hotel's name or mention check-in in the texts: the code handles the lodging.
- In "summary", sum up in 1 or 2 sentences what was adjusted.`,
    scopeDay: (n: number) => `Day ${n}`,
    scopeTrip: "whole trip",
  },
} satisfies Record<Locale, unknown>;

const FOOD_INTENT_RE =
  /\b(bar(?:es|s)?|pub|drinks?|cocktails?|noite|nightlife|evening|balada|clubs?|cervej\w*|beer|vinho|wine|gastronomi\w*|comida|food|restaurante\w*|restaurants?|cafe|café|coffee|ramen|sushi|pizza|vegetari\w*|vegan\w*|tapas|mercado\w*|markets?|dinner|lunch|breakfast|eat(?:ing)?)\b/iu;
const NIGHTLIFE_INTENT_RE = /\b(bar(?:es|s)?|pub|drinks?|noite|nightlife|evening|balada|clubs?|cervej\w*|beer|vinho|wine|cocktails?)\b/iu;

function foodIntent(instruction: string): { query?: string; kinds?: PlaceKind[] } {
  const m = instruction.match(FOOD_INTENT_RE);
  if (!m) return {};
  const nightlife = NIGHTLIFE_INTENT_RE.test(instruction);
  return {
    query: instruction.slice(0, 60),
    ...(nightlife ? { kinds: ["food", "cafe", "nightlife"] as PlaceKind[] } : {}),
  };
}

const placeScore = (p: Place) =>
  p.rating !== undefined ? p.rating * Math.log10((p.reviews ?? 0) + 1) : 0;

function candidateLine(p: Place, origin: LatLng, T: (typeof REFINE_TEXT)[Locale]): string {
  const distM = Math.round(haversineM(origin, p));
  const dist = distM < 1000 ? `${Math.max(50, Math.round(distM / 50) * 50)} m` : `${(distM / 1000).toFixed(1)} km`;
  const rating = p.rating !== undefined ? T.rating(p.rating, p.reviews) : "";
  const cuisine = p.cuisine ? ` | ${p.cuisine}` : "";
  return `- ${p.id} | ${p.name} | ${p.kind}${cuisine} | ${dist} ${T.fromLodging}${rating}`;
}

export async function refineTrip(opts: {
  trip: Trip;
  request: RefineRequest;
  model: LanguageModel;
  fetchImpl?: typeof fetch;
  cacheDir?: string;
  usageFile?: string;
  signal?: AbortSignal;
}): Promise<{ trip: Trip; summary: string }> {
  const { trip, request, model, fetchImpl = fetch, cacheDir, usageFile, signal } = opts;
  // o ajuste escreve no idioma em que a viagem foi escrita (sem lang = português)
  const locale = localeOrDefault(trip.lang);
  const T = REFINE_TEXT[locale];

  const targetDays =
    request.scope === "day"
      ? trip.days.filter((d) => d.n === request.day)
      : trip.days;
  if (!targetDays.length) {
    throw new RefineError(request.scope === "day" ? T.noDay(request.day) : T.noDays);
  }

  const targetNums = new Set(targetDays.map((d) => d.n));
  const untouchedIds = new Set<string>(
    trip.days
      .filter((d) => !targetNums.has(d.n))
      .flatMap((d) => d.items.map((it) => it.placeId))
      .filter((id): id is string => !!id),
  );

  const catalog = new Map<string, Place>(trip.places.map((p) => [p.id, p]));
  const targets = baseTargetsFor(trip, targetDays);
  const budget = new SearchBudget(REFINE_SEARCH_BUDGET);
  const deadline = Date.now() + PLACES_DEADLINE_MS;
  const ctx = { budget, fetchImpl, cacheDir, usageFile, signal, overpassOpts: { deadline }, locale };

  const foodFocus = foodIntent(request.instruction);
  for (const b of targets.slice(0, 2)) {
    const [attr, food] = await Promise.all([
      findAttractions(
        {
          base: b.name,
          latitude: b.latitude,
          longitude: b.longitude,
          interests: [request.instruction],
          avoid: trip.profile.avoid ?? [],
          limit: 15,
        },
        ctx,
      ),
      findFood({ latitude: b.latitude, longitude: b.longitude, radiusM: 2500, limit: 10, ...foodFocus }, ctx),
    ]);
    for (const p of [...attr.places, ...food.places]) {
      if (!catalog.has(p.id)) {
        catalog.set(p.id, { ...p, area: b.name, baseId: b.id });
      }
    }
  }

  const allPlaces = [...catalog.values()];
  const baseBlocks = targets.map((b) => {
    const pool = allPlaces
      .filter((p) => {
        if (untouchedIds.has(p.id)) return false;
        if (p.baseId) return p.baseId === b.id;
        return !p.area || p.area === b.name;
      })
      .sort((a, c) => placeScore(c) - placeScore(a) || (c.reviews ?? 0) - (a.reviews ?? 0) || haversineM(b.origin, a) - haversineM(b.origin, c))
      .slice(0, MAX_CANDIDATES_PER_BASE);
    return [
      T.baseHeader(b.name, b.id, b.stayLabel),
      pool.length ? pool.map((p) => candidateLine(p, b.origin, T)).join("\n") : T.noPool,
    ].join("\n");
  });

  const currentSummary = targetDays.map((d) => ({
    n: d.n,
    type: d.type ?? "normal",
    base: d.base,
    title: d.title,
    summary: d.summary,
    // check-in é do código: o modelo não o vê (nem o devolve como parada comum)
    items: d.items.filter((it) => it.role !== "lodging").map((it) => ({
      slot: it.slot,
      placeId: it.placeId,
      title: it.title,
      role: it.role ?? "secondary",
      note: it.note,
    })),
  }));

  const climateLine = trip.climate
    ? T.climate(trip.climate.avgHighC, trip.climate.avgLowC, Math.round(trip.climate.rainyDayShare * 100))
    : T.unknown;
  const brief = buildBrief(trip.profile, [], locale, trip.frame);
  const avoidLine = trip.profile.avoid?.length ? T.avoid(trip.profile.avoid.join(", ")) : "";

  const prompt = T.prompt({
    scope: request.scope === "day" ? T.scopeDay(request.day) : T.scopeTrip,
    instruction: request.instruction,
    brief,
    avoidLine,
    climateLine,
    currency: trip.frame?.currency || currencyOf(trip.profile, locale),
    current: JSON.stringify(currentSummary),
    blocks: baseBlocks.join("\n\n"),
    days: targetDays.length,
  });

  const { output } = await generateText({
    model,
    output: Output.object({ schema: describedIn(RefineOutputSchema, locale) }),
    prompt,
    maxRetries: 1,
    abortSignal: signal,
    providerOptions: { google: { thinkingConfig: { thinkingLevel: "medium" } } },
  });

  const used = new Set<string>(untouchedIds);
  const byModelN = new Map(output.days.map((d) => [d.n, d]));
  const referenced = new Map<string, Place>();

  const nextDays = trip.days.map((orig) => {
    if (!targetNums.has(orig.n)) return orig;
    const md = byModelN.get(orig.n);
    if (!md) return orig;

    const items: Item[] = [];
    for (const it of md.items) {
      if (isCheckInTitle(it.title)) continue; // eco do check-in: o código o refaz com o hotel atual
      if (it.placeId === null) {
        items.push({
          slot: it.slot,
          placeId: null,
          title: it.title,
          note: it.note,
          walkMinFromPrev: null,
          price: null,
          role: it.role,
          ...(it.durationMin !== null ? { durationMin: it.durationMin } : {}),
          ...(it.tip ? { tip: it.tip } : {}),
        });
        continue;
      }
      const p = catalog.get(it.placeId);
      if (!p || used.has(p.id)) continue;
      used.add(p.id);
      referenced.set(p.id, p);
      items.push({
        slot: it.slot,
        placeId: p.id,
        title: p.name,
        note: it.note,
        walkMinFromPrev: null,
        price: it.price ? orderRange(it.price) : null,
        role: it.role,
        ...(it.durationMin !== null ? { durationMin: it.durationMin } : {}),
        ...(it.tip ? { tip: it.tip } : {}),
      });
    }

    const updated: Day = {
      n: orig.n,
      type: orig.type === "travel" ? "travel" : md.type,
      base: orig.base,
      title: md.title,
      summary: md.summary,
      items,
    };
    return withWalkTimes(updated, catalog);
  });

  const knownIds = new Set(trip.places.map((p) => p.id));
  const addedPlaces = [...referenced.values()].filter((p) => !knownIds.has(p.id));
  const nextPlaces = addedPlaces.length ? [...trip.places, ...addedPlaces] : trip.places;

  return {
    trip: { ...trip, places: nextPlaces, days: nextDays },
    summary: output.summary,
  };
}
