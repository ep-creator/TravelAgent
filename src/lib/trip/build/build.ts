import type { LanguageModel } from "ai";
import { MONTH_NAMES, MONTH_NAMES_EN } from "@/lib/chat/notes";
import { missingText } from "@/lib/chat/readiness";
import type { Base, TripFrame } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import { missingForItinerary } from "@/lib/profile/missing";
import { enrichTripImages } from "@/lib/sources/images";
import { SearchBudget } from "@/lib/sources/serpapi";
import { getClimate } from "@/lib/tools/climate";
import { walkMinutes, type Place } from "@/lib/tools/places";
import { orderRange } from "../budget";
import { FRAME_REQUIRED } from "../body";
import { askPlan } from "./ask-plan";
import { searchAttractions, type SearchContext } from "./attraction-search";
import { buildBrief } from "./brief";
import { checkDays } from "./check-days";
import { dayPlan, MAX_DAYS, type PlannedDay } from "../days";
import { reconcileLodging } from "../lodging";
import { searchFood } from "./food-search";
import { groundStops } from "./ground-stops";
import { assignMeals } from "./meals";
import { FREE_OR_MEAL_TITLE_RE, norm, sameCityBaseIn } from "./place-match";
import type { Day, Plan, ProgressEvent, Trip } from "../schema";
import { newTripId } from "../store";
import { BUILD_TEXT } from "./build.text";
import { localizeError } from "@/lib/i18n/api";
import { localeOrDefault } from "@/lib/i18n/locale";

export class TripInputError extends Error {}

export function monthFromProfile(profile: TravelerProfile): number | null {
  const iso = profile.when?.startDate?.match(/^\d{4}-(\d{2})/);
  if (iso) return Number(iso[1]);
  const m = profile.when?.month ? norm(profile.when.month) : "";
  const i = MONTH_NAMES.findIndex((name) => m.includes(norm(name)));
  if (i >= 0) return i + 1;
  // perfis em inglês: nome inteiro do mês, como palavra ("May", "late November")
  const en = MONTH_NAMES_EN.findIndex((name) => new RegExp(`\\b${name.toLowerCase()}\\b`).test(m));
  return en >= 0 ? en + 1 : null;
}

/** Recalcula os minutos a pé entre paradas consecutivas que têm lugar. */
export function withWalkTimes(day: Day, byId: Map<string, Place>): Day {
  let prev: Place | null = null;
  return {
    ...day,
    items: day.items.map((it) => {
      const place = it.placeId ? byId.get(it.placeId) ?? null : null;
      const walk = place && prev ? walkMinutes(prev, place) : null;
      if (place) prev = place;
      return { ...it, walkMinFromPrev: walk };
    }),
  };
}

/** Teto de buscas na SerpApi para o roteiro inteiro (atrações + comida). */
export const TRIP_SEARCHES = 24;
/** Tempo para cada etapa de busca no OpenStreetMap (a rota tem 120 s para tudo, incluindo o clima e o modelo). */
const PLACES_BUDGET_MS = 30_000;
/** Buscas reservadas para a comida, por base. */
const FOOD_SEARCHES_PER_BASE = 2;

export type GenerateDaysOptions = {
  profile: TravelerProfile;
  /** Esqueleto aprovado (a viagem inteira: datas, trechos, bases). */
  frame: TripFrame;
  /** Só os dias a gerar, com `n` e base finais. */
  planned: PlannedDay[];
  /** Dias que ficam: seus lugares contam como usados (não repetir) e o catálogo é reaproveitado. */
  existing?: { days: Day[]; places: Place[] };
  model: LanguageModel;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Falas do viajante: entram no dossiê do planejador. */
  userTexts?: string[];
  /** Teto de tempo de cada etapa de busca no OpenStreetMap (testes usam um valor pequeno). */
  placesBudgetMs?: number;
  /** Cache e contador da SerpApi (testes usam pastas temporárias). */
  cacheDir?: string;
  usageFile?: string;
  /** Parar: vai para as buscas e para o modelo; a geração rejeita. */
  signal?: AbortSignal;
  /** Clima já conhecido da viagem: entra no prompt (sem ele, "desconhecido"). */
  climate?: Trip["climate"];
  onProgress?: (e: ProgressEvent) => void;
};

/**
 * Só do `buildTrip`: o clima é buscado junto com as atrações (e anunciado entre elas e o plano),
 * o 1º bloco pede também a visão geral (e os custos) e a conferência busca a foto de capa.
 */
type WholeTrip = { climate: () => Promise<Trip["climate"]> };

type Generated = { days: Day[]; places: Place[]; overview: Plan["overview"]; costs?: Plan["costs"]; coverImage?: string };

/**
 * Gera só os dias de `planned` (qualquer subconjunto da viagem): busca atrações e comida só das bases deles,
 * pede o plano ao modelo em blocos, confere os itens, encaixa refeições e tempos a pé.
 * O check-in fica com quem chama (`reconcileLodging` da viagem inteira); visão geral, custos, clima e capa, com o `buildTrip`.
 */
export async function generateDays(opts: GenerateDaysOptions): Promise<{ days: Day[]; places: Place[] }> {
  const { days, places } = await runDays(opts);
  return { days, places };
}

async function runDays(opts: GenerateDaysOptions, whole?: WholeTrip): Promise<Generated> {
  const { profile, frame, planned, model, fetchImpl = fetch, signal } = opts;
  const onProgress = opts.onProgress ?? (() => {});
  signal?.throwIfAborted();
  const locale = localeOrDefault(frame.lang);
  const w = BUILD_TEXT[locale];

  // chegada (dia 1) e volta (último dia) são da viagem inteira, não do pedaço gerado
  const lastN = Math.min(dayPlan(frame).length, MAX_DAYS);
  const baseById = new Map(frame.bases.map((b) => [b.id, b]));
  const baseIds = [...new Set(planned.map((d) => d.base))];
  const bases = baseIds.map((id) => baseById.get(id)).filter((b): b is Base => !!b);
  const sameCityBase = sameCityBaseIn(baseById);
  const brief = buildBrief(profile, opts.userTexts ?? [], locale, frame);
  const budgetMs = opts.placesBudgetMs ?? PLACES_BUDGET_MS;
  // dias que ficam: lugares e passeios deles não se repetem; o catálogo da viagem é o ponto de partida
  const existingDays = opts.existing?.days ?? [];
  const existingItems = existingDays.flatMap((d) => d.items);
  const usedBefore = existingItems.flatMap((it) => (it.placeId ? [it.placeId] : []));
  const usedTitlesBefore = existingItems
    .filter((it) => it.role !== "meal" && it.role !== "lodging" && !FREE_OR_MEAL_TITLE_RE.test(it.title))
    .map((it) => it.title);
  const catalog = opts.existing?.places ?? [];
  const catalogIds = new Set(catalog.map((p) => p.id));
  // teto de buscas: as atrações ficam com TRIP_SEARCHES − 2 por base (ao menos 1), repartidas entre as bases; o resto é da comida
  const attractionSearches = Math.max(1, TRIP_SEARCHES - FOOD_SEARCHES_PER_BASE * bases.length);
  const attractionBudgets = bases.map(
    (_, i) => new SearchBudget(Math.floor(attractionSearches / bases.length) + (i < attractionSearches % bases.length ? 1 : 0)),
  );
  const ctx = (budget: SearchBudget, deadline: number): SearchContext => ({
    budget,
    fetchImpl,
    cacheDir: opts.cacheDir,
    usageFile: opts.usageFile,
    overpassOpts: { deadline, signal },
    signal,
    locale,
  });

  // 1. atrações por base
  onProgress({ step: "areas", status: "running" });
  const attractionsDeadline = Date.now() + budgetMs;
  const { byBase, byId, notes } = await searchAttractions({
    bases,
    profile,
    catalog,
    sameCityBase,
    contexts: attractionBudgets.map((b) => ctx(b, attractionsDeadline)),
    signal,
  });
  const attractionCount = new Set([...byBase.values()].flat().map((p) => p.id)).size;
  onProgress({
    step: "areas",
    status: attractionCount ? "done" : "failed",
    detail: [w.attractionsFound(attractionCount, bases.length), ...notes].join(". "),
  });

  // 2. clima: o do buildTrip (busca iniciada junto com as atrações) ou o que a viagem já tem
  const climate = whole ? await whole.climate() : (opts.climate ?? null);
  signal?.throwIfAborted();

  // 3. plano (modelo): em blocos de poucos dias para manter a mesma riqueza até o fim; refeições ficam com o código
  onProgress({ step: "plan", status: "running" });
  const asked = await askPlan({ model, brief, climate, frame, planned, bases, byBase, profile, usedBefore, usedTitlesBefore, wholeTrip: !!whole, locale, signal });
  signal?.throwIfAborted();
  onProgress({ step: "plan", status: "done" });

  // conferência dos itens do modelo; evita dias normais vazios
  const checkedPlan = checkDays({ planned, lastN, startDate: frame.dates.start, asked, baseById, byBase, byId, sameCityBase, usedBefore, w });
  let days = checkedPlan.days;

  // 3b. auto-grounding (apenas em uso real), antes de buscar comida
  if (opts.fetchImpl === undefined) await groundStops({ days, byId, baseById, fetchImpl, locale, signal });

  // 4. comida perto das âncoras (até 3 grupos por base) em lotes paralelos de 4 e refeições encaixadas pelo código
  onProgress({ step: "places", status: "running" });
  const foodDeadline = Date.now() + budgetMs;
  const attractionsUsed = attractionBudgets.reduce((n, b) => n + b.used, 0);
  const foodBudget = new SearchBudget(TRIP_SEARCHES - attractionsUsed);
  const { foodByBase, groupCount } = await searchFood({
    bases,
    days,
    byId,
    catalogIds,
    profile,
    sameCityBase,
    context: ctx(foodBudget, foodDeadline),
    w,
    signal,
  });
  const foodCount = [...foodByBase.values()].reduce((n, f) => n + f.length, 0);
  const allPlaces = [...byId.values()];
  const mealsUsed = new Set<string>(usedBefore);
  const stayOf = (baseId: string) => {
    const b = baseById.get(baseId);
    return b && b.chosenStay !== null ? b.areas[b.chosenArea]?.stays[b.chosenStay] : undefined;
  };
  const stayAsPlace = (baseId?: string): Place | undefined => {
    if (!baseId) return undefined;
    const s = stayOf(baseId);
    if (!s || s.latitude === undefined || s.longitude === undefined) return undefined;
    return { id: `stay:${baseId}`, name: s.name, kind: "sight", latitude: s.latitude, longitude: s.longitude, distanceM: 0 };
  };
  // base de cada dia da viagem (os que ficam e os gerados): o café depende de onde se dormiu na noite anterior
  const baseOfDay = new Map<number, string | undefined>([...existingDays, ...days].map((d) => [d.n, d.base]));
  days = days.map((d) => {
    const nightBase = baseOfDay.get(d.n - 1);
    return assignMeals(d, allPlaces, foodByBase.get(d.base!) ?? [], mealsUsed, {
      // café no hotel onde se dormiu na noite anterior (no dia da chegada, não há)
      breakfastIncluded: !!nightBase && stayOf(nightBase)?.breakfast === true,
      food: profile.food,
      stayPlace: stayAsPlace(d.base),
      locale,
    });
  });
  onProgress({
    step: "places",
    status: groupCount && !foodCount ? "failed" : "done",
    detail: groupCount
      ? foodCount
        ? w.foodFound(foodCount)
        : w.foodNone
      : w.foodNoAnchors,
  });

  // 5. conferência final: caminhada entre paradas, fotos extras para capa/âncoras (apenas em uso real) e avisos
  onProgress({ step: "check", status: "running" });
  const checked = days.map((d) => withWalkTimes(d, byId));
  let finalPlaces = allPlaces;
  let coverImage: string | undefined;
  if (opts.fetchImpl === undefined) {
    const anchorIds = checked.flatMap((d) => d.items).filter((it) => it.role === "anchor" && it.placeId).map((it) => it.placeId!);
    const enriched = await enrichTripImages(
      { destinationName: whole ? profile.destination?.name : undefined, places: allPlaces, anchorIds },
      fetchImpl,
    );
    signal?.throwIfAborted();
    finalPlaces = enriched.places;
    coverImage = enriched.coverImage;
  }
  onProgress({ step: "check", status: "done", ...(checkedPlan.warnings.length && { detail: checkedPlan.warnings.join(" ") }) });

  return {
    days: checked,
    places: finalPlaces,
    overview: asked.overview ?? { why: "", neighborhoods: [], checklist: [] },
    ...(asked.costs && { costs: asked.costs }),
    ...(coverImage ? { coverImage } : {}),
  };
}

export async function buildTrip(opts: {
  profile: TravelerProfile;
  /** Esqueleto: só monta com ele aprovado. */
  frame?: TripFrame;
  model: LanguageModel;
  fetchImpl?: typeof fetch;
  now?: Date;
  newId?: () => string;
  /** Falas do viajante: entram no dossiê do planejador. */
  userTexts?: string[];
  /** Teto de tempo de cada etapa de busca no OpenStreetMap (testes usam um valor pequeno). */
  placesBudgetMs?: number;
  /** Cache e contador da SerpApi (testes usam pastas temporárias). */
  cacheDir?: string;
  usageFile?: string;
  onProgress: (e: ProgressEvent) => void;
}): Promise<Trip> {
  const { profile, model, fetchImpl = fetch, now = new Date(), onProgress } = opts;
  const frame = opts.frame;
  if (frame?.status !== "approved") throw new TripInputError(FRAME_REQUIRED);
  // o idioma da viagem é o do esqueleto aprovado (sem lang = português, como as viagens antigas)
  const locale = localeOrDefault(frame.lang);
  const w = BUILD_TEXT[locale];
  if (missingForItinerary(profile).length) throw new TripInputError(w.missingProfile(missingText(profile, locale)));

  const planned = dayPlan(frame).slice(0, MAX_DAYS);

  // clima da primeira base, buscado em paralelo com as atrações (dentro do generateDays) e anunciado depois delas
  const month = Number(frame.dates.start.match(/^\d{4}-(\d{2})/)?.[1]) || monthFromProfile(profile);
  const first = planned.map((d) => frame.bases.find((b) => b.id === d.base)).find((b): b is Base => !!b);
  const climatePromise = month && first ? getClimate({ latitude: first.latitude, longitude: first.longitude, month }, fetchImpl, now) : null;
  let climate: Trip["climate"] = null;
  const awaitClimate = async () => {
    onProgress({ step: "climate", status: "running" });
    if (climatePromise) {
      const c = await climatePromise;
      if (c.ok) climate = c;
      onProgress({ step: "climate", status: c.ok ? "done" : "failed", detail: c.ok ? `${c.avgHighC}° / ${c.avgLowC}°` : localizeError(c.error, locale) });
    } else {
      onProgress({ step: "climate", status: "done", detail: w.climateDetail });
    }
    return climate;
  };

  // todos os dias da viagem: atrações, plano, conferência, refeições e tempos a pé
  const generated = await runDays(
    {
      profile,
      frame,
      planned,
      model,
      // sem fetchImpl = uso real (auto-grounding e fotos)
      fetchImpl: opts.fetchImpl,
      now,
      userTexts: opts.userTexts,
      placesBudgetMs: opts.placesBudgetMs,
      cacheDir: opts.cacheDir,
      usageFile: opts.usageFile,
      onProgress,
    },
    { climate: awaitClimate },
  );

  const trip: Trip = {
    id: (opts.newId ?? newTripId)(),
    createdAt: now.toISOString(),
    profile,
    climate,
    ...(generated.coverImage ? { coverImage: generated.coverImage } : {}),
    places: generated.places,
    days: generated.days,
    overview: generated.overview,
    // com esqueleto os custos vêm do frame; o modelo não é mais perguntado (se mandar mesmo assim, fica guardado)
    ...(generated.costs && {
      costs: {
        flightPerPerson: orderRange(generated.costs.flightPerPerson),
        lodgingPerNight: orderRange(generated.costs.lodgingPerNight),
        foodPerDayPerPerson: orderRange(generated.costs.foodPerDayPerPerson),
        localTransportPerDayPerPerson: orderRange(generated.costs.localTransportPerDayPerPerson),
      },
    }),
    frame,
    // português não grava o campo: a viagem fica igual às de antes
    ...(locale === "en" ? { lang: "en" as const } : {}),
  };
  // o check-in e a coerência do café saem do hotel escolhido, não do texto do modelo
  return reconcileLodging(trip);
}
