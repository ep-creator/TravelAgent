import { generateText, Output, type LanguageModel } from "ai";
import { missingText } from "@/lib/chat/readiness";
import type { Base, TripFrame } from "@/lib/frame/schema";
import { missingForItinerary, type TravelerProfile } from "@/lib/profile";
import { findAttractions, findFood } from "@/lib/sources/attractions";
import { enrichTripImages } from "@/lib/sources/images";
import { SearchBudget } from "@/lib/sources/serpapi";
import { stripAccents } from "@/lib/text";
import { getClimate } from "@/lib/tools/climate";
import { geocode } from "@/lib/tools/geocode";
import { haversineM, type LatLng, type Place } from "@/lib/tools/places";
import { currencyOf, orderRange } from "./budget";
import { FRAME_REQUIRED } from "./body";
import { buildBrief } from "./brief";
import { dayPlan, type PlannedDay } from "./days";
import { reconcileLodging } from "./lodging";
import { assignMeals, isMealKind, MEAL_RADIUS_M } from "./meals";
import { PlanSchema, type Day, type Item, type Plan, type ProgressEvent, type Trip } from "./schema";
import { newTripId } from "./store";
import { BUILD_TEXT } from "./build.text";
import { localizeError } from "@/lib/i18n/api";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";

export class TripInputError extends Error {}

const WALK_M_PER_MIN = 80;
export const MAX_DAYS = 14;
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MONTHS_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const norm = (s: string) => stripAccents(s.toLowerCase());

export function monthFromProfile(profile: TravelerProfile): number | null {
  const iso = profile.when?.startDate?.match(/^\d{4}-(\d{2})/);
  if (iso) return Number(iso[1]);
  const m = profile.when?.month ? norm(profile.when.month) : "";
  const i = MONTHS.findIndex((name) => m.includes(norm(name)));
  if (i >= 0) return i + 1;
  // perfis em inglês: nome inteiro do mês, como palavra ("May", "late November")
  const en = MONTHS_EN.findIndex((name) => new RegExp(`\\b${name}\\b`).test(m));
  return en >= 0 ? en + 1 : null;
}

export function walkMinutes(a: Place, b: Place) {
  return Math.max(1, Math.round(haversineM(a, b) / WALK_M_PER_MIN));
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
/** Máximo de dias gerados por chamada ao modelo para manter o mesmo nível de detalhe nos dias finais. */
const CHUNK_DAYS = 6;
const FREE_OR_MEAL_TITLE_RE = /\b(livre|descanso|almo[cç]o|jantar|caf[eé] da manh[aã]|free|rest|lunch|dinner|breakfast)\b/i;
const MAX_AUTO_GROUND_ITEMS = 8;
const AUTO_GROUND_DIST_M = 120_000;
const AUTO_GROUND_TIMEOUT_MS = 4_000;
const ChunkPlanSchema = PlanSchema.pick({ days: true });
/** Âncoras a até 1,5 km do centro de um grupo entram nele; cada grupo gera 1 busca de comida. */
const FOOD_GROUP_M = 1500;
const MAX_FOOD_GROUPS = 3;
/** Tempo para cada etapa de busca no OpenStreetMap (a rota tem 120 s para tudo, incluindo o clima e o modelo). */
const PLACES_BUDGET_MS = 30_000;
/** Teto do raio da busca de comida de um grupo de âncoras. */
const MAX_FOOD_RADIUS_M = 3000;
/** Buscas reservadas para a comida, por base. */
const FOOD_SEARCHES_PER_BASE = 2;
/** Lugares para comer por grupo de âncoras. */
const FOOD_LIMIT = 20;


/** Trecho do esqueleto usado em cada dia de deslocamento: chegada, troca de base (na ordem) e volta. */
function legsByDay(frame: TripFrame, days: PlannedDay[]): Map<number, TripFrame["legs"][number]> {
  const out = new Map<number, TripFrame["legs"][number]>();
  let next = 0;
  days.forEach((d, i) => {
    if (d.type !== "travel") return;
    const last = i === days.length - 1 && i > 0;
    const leg = last ? frame.legs[frame.legs.length - 1] : frame.legs[next++];
    if (leg) out.set(d.n, leg);
  });
  return out;
}

type W = (typeof BUILD_TEXT)[Locale];

function compass(from: LatLng, to: LatLng, dirs: readonly string[]): string {
  const dLat = to.latitude - from.latitude;
  const dLng = (to.longitude - from.longitude) * Math.cos(((from.latitude + to.latitude) / 2) * (Math.PI / 180));
  if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return "";
  const deg = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
  return dirs[Math.round(deg / 45) % 8];
}

function zoneLabels(list: Place[], origin: LatLng, w: W): Map<string, { zone: string; distM: number; dir: string }> {
  const sorted = [...list].sort((a, b) => haversineM(origin, a) - haversineM(origin, b));
  const seeds: LatLng[] = [];
  const out = new Map<string, { zone: string; distM: number; dir: string }>();
  for (const p of sorted) {
    let idx = seeds.findIndex((s) => haversineM(s, p) <= FOOD_GROUP_M);
    if (idx < 0) {
      idx = seeds.length;
      seeds.push({ latitude: p.latitude, longitude: p.longitude });
    }
    const zone = w.zone(idx < 26 ? String.fromCharCode(65 + idx) : `${idx + 1}`);
    out.set(p.id, { zone, distM: Math.round(haversineM(origin, p)), dir: compass(origin, p, w.dirs) });
  }
  return out;
}

function formatDist(distM: number, dir: string, refLabel: string): string {
  const d = distM < 1000 ? `${Math.max(50, Math.round(distM / 50) * 50)} m` : `${(distM / 1000).toFixed(1)} km`;
  return `${d}${dir ? ` ${dir}` : ""} ${refLabel}`;
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function dayCalendar(startIso: string, n: number, w: W): { dateLabel: string; weekdayKey: string; weekdayPt: string } | null {
  const m = startIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n - 1));
  const wd = d.getUTCDay();
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return { dateLabel: w.dateLabel(dd, mm), weekdayKey: WEEKDAY_KEYS[wd], weekdayPt: w.weekdays[wd] };
}

function attractionLine(alias: string, p: Place, w: W, geo?: { zone: string; distM: number; dir: string }, refLabel = w.fromCenter, isAnchorMatch = false) {
  const rating = p.rating !== undefined ? w.rating(p.rating, p.reviews) : "";
  const cuisine = p.cuisine ? ` | ${p.cuisine}` : "";
  const placeGeo = geo ? ` | ${geo.zone} · ${formatDist(geo.distM, geo.dir, refLabel)}` : "";
  const closed = p.closedDays?.length ? w.closed(p.closedDays.map((k) => w.weekdayShort[k] ?? k).join(", ")) : "";
  const hours = p.openingHours ? w.hours(p.openingHours) : "";
  const desc = p.description ? ` | ${p.description.slice(0, 120)}` : "";
  const star = isAnchorMatch ? w.star : "";
  return `- ${alias} | ${p.name} | ${p.kind}${placeGeo}${cuisine}${rating}${closed}${hours}${desc}${star}`;
}

function planPrompt(o: {
  brief: string;
  climateLine: string;
  frame: TripFrame;
  days: PlannedDay[];
  bases: Base[];
  attractions: Map<string, Place[]>;
  profile: TravelerProfile;
  alreadyUsedTitles?: string[];
  locale: Locale;
}): { prompt: string; aliasToPlace: Map<string, Place> } {
  const { frame, days, profile } = o;
  const w = BUILD_TEXT[o.locale];
  const baseName = new Map(frame.bases.map((b) => [b.id, b.name]));
  // trechos contados na viagem inteira: um bloco (ou só alguns dias) não começa pelo voo de chegada
  const legs = legsByDay(frame, dayPlan(frame).slice(0, MAX_DAYS));
  const aliasToPlace = new Map<string, Place>();
  let seq = 1;
  const dayLines = days.map((d) => {
    const leg = legs.get(d.n);
    const cal = dayCalendar(frame.dates.start, d.n, w);
    const when = cal ? ` (${cal.dateLabel}, ${cal.weekdayPt})` : "";
    const how = leg ? ` (${w.mode[leg.mode]} ${leg.from} → ${leg.to}${leg.durationMin ? `, ~${Math.round(leg.durationMin / 60)} h` : ""})` : "";
    return w.dayLine(d.n, when, baseName.get(d.base) ?? d.base, d.type, how);
  });
  const baseBlocks = o.bases.map((b) => {
    const list = o.attractions.get(b.id) ?? [];
    const area = b.areas[b.chosenArea];
    const stay = b.chosenStay !== null ? area?.stays[b.chosenStay] : undefined;
    const origin: LatLng =
      stay?.latitude !== undefined && stay?.longitude !== undefined
        ? { latitude: stay.latitude, longitude: stay.longitude }
        : area
          ? { latitude: area.latitude, longitude: area.longitude }
          : { latitude: b.latitude, longitude: b.longitude };
    const stayLine = stay
      ? w.stay(stay.name, area?.name)
      : area
        ? w.area(area.name)
        : "";
    const zones = zoneLabels(list, origin, w);
    const refLabel = stay || area ? w.fromLodging : w.fromCenter;
    const normAnchors = b.anchors.map(norm).filter(Boolean);
    const isAnchorMatch = (name: string) => {
      const n = norm(name);
      return normAnchors.some((a) => n.includes(a) || a.includes(n));
    };
    const lines = list.map((p) => {
      const alias = `P${seq++}`;
      aliasToPlace.set(alias, p);
      return attractionLine(alias, p, w, zones.get(p.id), refLabel, isAnchorMatch(p.name));
    });
    return [
      `### ${b.name} (${b.id})`,
      stayLine,
      b.anchors.length ? w.anchors(b.anchors.join(", ")) : "",
      b.dayTrips.length ? w.dayTrips(b.dayTrips.join(", ")) : "",
      lines.length ? lines.join("\n") : w.noAttractions,
    ]
      .filter(Boolean)
      .join("\n");
  });
  const pace = w.pace[profile.pacing ?? "balanced"];
  const smallChild = frame.people.childrenAges.some((a) => a < 6);
  const freeHalf = smallChild || profile.pacing === "slow" ? w.freeHalf(smallChild) : "";
  const avoidLine = profile.avoid?.length ? w.avoid(profile.avoid.join(", ")) : "";
  const usedLine = o.alreadyUsedTitles?.length ? w.used(o.alreadyUsedTitles.join(", ")) : "";
  const prompt = w.body({
    days: days.length,
    usedLine,
    brief: o.brief,
    avoidLine,
    climateLine: o.climateLine,
    dayLines: dayLines.join("\n"),
    baseBlocks: baseBlocks.join("\n\n"),
    paceRule: pace.rule,
    freeHalf,
    currency: frame.currency || currencyOf(profile, o.locale),
  });
  return { prompt, aliasToPlace };
}

type Group = { center: LatLng; members: LatLng[] };
export type AnchorGroup = { center: LatLng; radiusM: number };

/**
 * Agrupa âncoras próximas: entra no grupo quem está a até 1,5 km do centro (que vira a média dos membros).
 * No máximo 3 grupos; as demais entram à força no mais próximo, sem mover o centro.
 * Raio da busca de comida = maior distância do centro a um membro + 800 m, até 3 km.
 */
export function groupAnchors(points: LatLng[]): AnchorGroup[] {
  const groups: Group[] = [];
  const centerOf = (ms: LatLng[]) => ({
    latitude: ms.reduce((s, m) => s + m.latitude, 0) / ms.length,
    longitude: ms.reduce((s, m) => s + m.longitude, 0) / ms.length,
  });
  for (const p of points) {
    const nearest = groups.map((g) => ({ g, d: haversineM(g.center, p) })).sort((a, b) => a.d - b.d)[0];
    if (nearest && nearest.d <= FOOD_GROUP_M) {
      nearest.g.members.push(p);
      nearest.g.center = centerOf(nearest.g.members);
    } else if (nearest && groups.length >= MAX_FOOD_GROUPS) {
      nearest.g.members.push(p);
    } else {
      groups.push({ center: { latitude: p.latitude, longitude: p.longitude }, members: [p] });
    }
  }
  return groups.map((g) => ({
    center: g.center,
    radiusM: Math.min(MAX_FOOD_RADIUS_M, Math.max(...g.members.map((m) => haversineM(g.center, m))) + MEAL_RADIUS_M),
  }));
}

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
  const ctx = (budget: SearchBudget, deadline: number) => ({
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
  const byBase = new Map<string, Place[]>();
  const byId = new Map<string, Place>(catalog.map((p) => [p.id, p]));
  const notes: string[] = [];
  const sameCityBase = (aId?: string, bId?: string): boolean => {
    if (!aId || !bId) return false;
    if (aId === bId) return true;
    const a = baseById.get(aId);
    const b = baseById.get(bId);
    return !!a && !!b && (norm(a.name) === norm(b.name) || haversineM(a, b) <= 20_000);
  };

  const baseAttractionResults = await Promise.all(
    bases.map((b, i) =>
      findAttractions(
        {
          base: b.name,
          latitude: b.latitude,
          longitude: b.longitude,
          interests: profile.interests ?? [],
          avoid: profile.avoid ?? [],
          anchors: b.anchors,
          dayTrips: b.dayTrips,
          limit: 35,
        },
        ctx(attractionBudgets[i], attractionsDeadline),
      ),
    ),
  );
  signal?.throwIfAborted();
  for (const [i, b] of bases.entries()) {
    const r = baseAttractionResults[i];
    if (r.note && r.source !== "osm") notes.push(r.note);
    const own: Place[] = [];
    for (const p of r.places) {
      const existing = byId.get(p.id);
      if (existing) {
        // Mesma cidade visitada novamente (ex.: milao -> ... -> milao-2) compartilha o acervo da base original
        if (sameCityBase(existing.baseId, b.id)) own.push(existing);
        continue;
      }
      const place = { ...p, area: b.name, baseId: b.id };
      byId.set(p.id, place);
      own.push(place);
    }
    // atrações do catálogo da mesma cidade que a busca não trouxe de volta continuam valendo
    for (const p of catalog) {
      if (!isMealKind(p.kind) && sameCityBase(p.baseId, b.id) && !own.includes(p)) own.push(p);
    }
    byBase.set(b.id, own);
  }
  const attractionCount = new Set([...byBase.values()].flat().map((p) => p.id)).size;
  onProgress({
    step: "areas",
    status: attractionCount ? "done" : "failed",
    detail: [w.attractionsFound(attractionCount, bases.length), ...notes].join(". "),
  });

  // 2. clima: o do buildTrip (busca iniciada junto com as atrações) ou o que a viagem já tem
  const climate = whole ? await whole.climate() : (opts.climate ?? null);
  signal?.throwIfAborted();

  // 3. plano (modelo): em blocos de até CHUNK_DAYS dias para manter a mesma riqueza até o fim; refeições ficam com o código
  onProgress({ step: "plan", status: "running" });
  const climateLine = climate
    ? w.climateLine(climate.avgHighC, climate.avgLowC, Math.round(climate.rainyDayShare * 100), climate.years.join("–"))
    : w.climateUnknown;
  const chunks: PlannedDay[][] = [];
  for (let start = 0; start < planned.length; start += CHUNK_DAYS) {
    chunks.push(planned.slice(start, start + CHUNK_DAYS));
  }
  const chunkUsedIds = new Set<string>(usedBefore);
  const chunkUsedTitles: string[] = [...usedTitlesBefore];
  const aliasesByModelDay = new WeakMap<Plan["days"][number], Map<string, Place>>();
  let planOverview: Plan["overview"] | null = null;
  let planCosts: Plan["costs"] | undefined;
  const planDaysOut: Plan["days"] = [];
  for (const [ci, chunk] of chunks.entries()) {
    const chunkBaseIds = new Set(chunk.map((d) => d.base));
    const chunkBases = bases.filter((b) => chunkBaseIds.has(b.id));
    const chunkAttractions = new Map<string, Place[]>();
    for (const b of chunkBases) {
      const allForBase = byBase.get(b.id) ?? [];
      const unused = allForBase.filter((p) => !chunkUsedIds.has(p.id));
      chunkAttractions.set(b.id, unused.length ? unused : allForBase);
    }
    const built = planPrompt({
      brief,
      climateLine,
      frame,
      days: chunk,
      bases: chunkBases,
      attractions: chunkAttractions,
      profile,
      alreadyUsedTitles: chunkUsedTitles,
      locale,
    });
    const ask = {
      model,
      prompt: built.prompt,
      maxRetries: 1,
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "medium" } } },
      abortSignal: signal,
    };
    let modelDays: Plan["days"];
    // a visão geral (e os custos) só no 1º bloco do buildTrip; os outros blocos, e o generateDays, pedem só os dias
    if (whole && ci === 0) {
      const { output } = await generateText({ ...ask, output: Output.object({ schema: describedIn(PlanSchema, locale) }) });
      planOverview = output.overview;
      planCosts = output.costs;
      modelDays = output.days;
    } else {
      const { output } = await generateText({ ...ask, output: Output.object({ schema: describedIn(ChunkPlanSchema, locale) }) });
      modelDays = output.days;
    }
    planDaysOut.push(...modelDays);
    for (const d of modelDays) {
      aliasesByModelDay.set(d, built.aliasToPlace);
      for (const it of d.items) {
        const resolved = it.placeId ? (built.aliasToPlace.get(it.placeId.trim().toUpperCase())?.id ?? it.placeId) : null;
        if (resolved) chunkUsedIds.add(resolved);
        if (it.title && !FREE_OR_MEAL_TITLE_RE.test(it.title)) chunkUsedTitles.push(it.title);
      }
    }
  }
  signal?.throwIfAborted();
  onProgress({ step: "plan", status: "done" });

  // conferência dos itens do modelo: resolve aliases (P1..Pn), ids exatos e fallback por título; evita dias normais vazios
  const warnings: string[] = [];
  let removed = 0;
  const used = new Set<string>(usedBefore);
  const usedModelDays = new Set<number>();
  const resolveModelPlace = (
    pdBase: string,
    rawId: string | null,
    title: string,
    chunkAliases?: Map<string, Place>,
  ): Place | undefined => {
    const candidates: (Place | undefined)[] = [];
    if (rawId) {
      const cleanId = rawId.trim();
      candidates.push(chunkAliases?.get(cleanId.toUpperCase()), byId.get(cleanId), byId.get(`google:${cleanId}`));
    }
    const basePool = byBase.get(pdBase) ?? [];
    const nt = norm(title).trim();
    if (nt.length >= 4 && !FREE_OR_MEAL_TITLE_RE.test(title)) {
      candidates.push(
        basePool.find((p) => !used.has(p.id) && norm(p.name) === nt),
        basePool.find((p) => !used.has(p.id) && (norm(p.name).includes(nt) || (norm(p.name).length >= 5 && nt.includes(norm(p.name))))),
      );
    }
    return candidates.find((p): p is Place => !!p && sameCityBase(p.baseId, pdBase) && !isMealKind(p.kind) && !used.has(p.id));
  };

  /** Dia do modelo pelo `n`; pela posição só se aquele índice ainda não foi usado. */
  const modelDay = (n: number, i: number) => {
    let k = planDaysOut.findIndex((d, j) => d.n === n && !usedModelDays.has(j));
    if (k < 0 && i < planDaysOut.length && !usedModelDays.has(i)) k = i;
    if (k < 0) return undefined;
    usedModelDays.add(k);
    return planDaysOut[k];
  };
  // Passada 1: resolve tudo o que o modelo já escolheu, garantindo que dias anteriores não roubem paradas dos seguintes
  const resolvedDays = planned.map((pd, i) => {
    const md = modelDay(pd.n, i);
    const mdAliases = md ? aliasesByModelDay.get(md) : undefined;
    const items: Item[] = [];
    for (const it of md?.items ?? []) {
      const p = resolveModelPlace(pd.base, it.placeId, it.title, mdAliases);
      if (it.placeId && !p) {
        removed++;
        continue;
      }
      if (!p) {
        items.push({
          slot: it.slot,
          ...(it.time ? { time: it.time } : {}),
          placeId: null,
          title: it.title,
          note: it.note,
          walkMinFromPrev: null,
          price: it.price ? orderRange(it.price) : null,
          role: it.role,
          ...(it.durationMin !== null && it.durationMin >= 0 && { durationMin: it.durationMin }),
          ...(it.tip && { tip: it.tip }),
        });
        continue;
      }
      used.add(p.id);
      items.push({
        slot: it.slot,
        ...(it.time ? { time: it.time } : {}),
        placeId: p.id,
        title: p.name,
        note: it.note,
        walkMinFromPrev: null,
        price: it.price ? orderRange(it.price) : null,
        role: it.role,
        ...(it.durationMin !== null && it.durationMin >= 0 && { durationMin: it.durationMin }),
        ...(it.tip && { tip: it.tip }),
      });
    }
    let type: Day["type"] = "travel";
    let dayItems = items;
    const isEndpointTravel = pd.type === "travel" && (pd.n === 1 || pd.n === lastN);
    if (isEndpointTravel) {
      // chegada ou partida: no máximo 1 atividade com lugar, leve
      let kept = false;
      dayItems = items.flatMap((x) => {
        if (!x.placeId) return [x];
        if (kept) {
          removed++;
          return [];
        }
        kept = true;
        return [{ ...x, role: "secondary" as const }];
      });
    } else if (pd.type !== "travel") {
      // bate-volta só quando a base tem bate-voltas no esqueleto
      const hasDayTrips = (baseById.get(pd.base)?.dayTrips.length ?? 0) > 0;
      type = md && (md.type === "free" || (md.type === "daytrip" && hasDayTrips)) ? md.type : "normal";
    }
    return { pd, md, type, dayItems };
  });

  // Passada 2: garante >= 2 visitas/atrações em todo dia intermediário (excluindo chegada e partida) quando há acervo na base
  let days: Day[] = resolvedDays.map(({ pd, md, type: initType, dayItems: initItems }) => {
    let type = initType;
    let dayItems = initItems;
    const isInteriorDay = pd.n > 1 && pd.n < lastN;
    let placed = dayItems.filter((x) => x.placeId);
    if (isInteriorDay && placed.length < 2) {
      const needed = 2 - placed.length;
      const cal = dayCalendar(frame.dates.start, pd.n, w);
      const isOpen = (p: Place) => !cal || !p.closedDays?.includes(cal.weekdayKey);
      const anchorPlace = placed[0]?.placeId ? byId.get(placed[0].placeId) : undefined;
      const candidates = (byBase.get(pd.base) ?? [])
        .filter((p) => !used.has(p.id) && !isMealKind(p.kind))
        .sort((a, b) => {
          const openDiff = Number(isOpen(b)) - Number(isOpen(a));
          if (openDiff !== 0) return openDiff;
          if (anchorPlace) return haversineM(anchorPlace, a) - haversineM(anchorPlace, b);
          return 0;
        });
      const picks = candidates.slice(0, needed);
      if (picks.length) {
        if (type === "free") type = "normal";
        const usedSlots = new Set(dayItems.map((x) => x.slot));
        const candidateSlots = (["morning", "afternoon", "sunset"] as const).filter((s) => !usedSlots.has(s));
        const fillTimes: Record<"morning" | "afternoon" | "sunset", string> = { morning: "09:30", afternoon: "14:30", sunset: "17:00" };
        const addedItems: Item[] = picks.map((p, idx) => {
          used.add(p.id);
          const slot = candidateSlots[idx] ?? "afternoon";
          return {
            slot,
            time: fillTimes[slot],
            placeId: p.id,
            title: p.name,
            note: p.description ?? w.pickedNote(p.name, baseById.get(pd.base)?.name ?? pd.base),
            walkMinFromPrev: null,
            price: null,
            role: placed.length + idx === 0 ? ("anchor" as const) : ("secondary" as const),
            durationMin: 90,
            ...(p.openingHours ? { tip: w.hoursTip(p.openingHours) } : {}),
          };
        });
        const cleanExisting = dayItems.filter((x) => x.placeId || !FREE_OR_MEAL_TITLE_RE.test(x.title));
        const SLOT_ORDER = ["morning", "lunch", "afternoon", "sunset", "evening"] as const;
        dayItems = [...cleanExisting, ...addedItems].sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
        placed = dayItems.filter((x) => x.placeId);
      }
    }
    if (type === "normal") {
      const substantive = dayItems.filter((x) => x.placeId || !FREE_OR_MEAL_TITLE_RE.test(x.title));
      if (!substantive.length) {
        type = "free";
        warnings.push(w.dayLeftFree(pd.n));
      } else if (placed.length && !placed.some((x) => x.role === "anchor")) {
        placed[0].role = "anchor";
      }
    } else if (isInteriorDay && placed.length && !placed.some((x) => x.role === "anchor")) {
      placed[0].role = "anchor";
    }
    return { n: pd.n, type, base: pd.base, title: md?.title ?? w.dayTitle(pd.n), summary: md?.summary ?? "", items: dayItems };
  });
  if (removed) warnings.unshift(w.removed(removed));

  // 3b. auto-grounding (apenas em uso real): tenta geocodificar até 8 paradas nomeadas sem placeId antes de buscar comida
  if (opts.fetchImpl === undefined) {
    const candidates: Array<{ dayIdx: number; itemIdx: number; base: Base; title: string }> = [];
    const seenGeo = new Set<string>();
    for (const [dayIdx, d] of days.entries()) {
      if (d.type === "free") continue;
      const b = d.base ? baseById.get(d.base) : undefined;
      if (!b) continue;
      for (const [itemIdx, it] of d.items.entries()) {
        if (it.placeId || FREE_OR_MEAL_TITLE_RE.test(it.title) || it.title.trim().length < 3) continue;
        const key = `${b.id}|${norm(it.title)}`;
        if (seenGeo.has(key)) continue;
        seenGeo.add(key);
        candidates.push({ dayIdx, itemIdx, base: b, title: it.title });
        if (candidates.length >= MAX_AUTO_GROUND_ITEMS) break;
      }
      if (candidates.length >= MAX_AUTO_GROUND_ITEMS) break;
    }
    if (candidates.length) {
      const resolved = await Promise.allSettled(
        candidates.map(async (c) => {
          const timeout = new Promise<null>((r) => setTimeout(() => r(null), AUTO_GROUND_TIMEOUT_MS));
          const lookup = geocode({ query: c.title }, fetchImpl, locale).then((res) => {
            if (!res.ok) return null;
            return res.candidates
              .map((cand) => ({ cand, d: haversineM(c.base, cand) }))
              .filter((x) => x.d <= AUTO_GROUND_DIST_M)
              .sort((a, b) => a.d - b.d)[0] ?? null;
          });
          return Promise.race([lookup, timeout]);
        }),
      );
      signal?.throwIfAborted();
      for (const [i, res] of resolved.entries()) {
        if (res.status !== "fulfilled" || !res.value) continue;
        const { cand, d } = res.value;
        const { dayIdx, itemIdx, base: b } = candidates[i];
        const placeId = `geo:${cand.id}`;
        if (!byId.has(placeId)) {
          byId.set(placeId, {
            id: placeId,
            name: candidates[i].title,
            kind: "sight",
            latitude: cand.latitude,
            longitude: cand.longitude,
            distanceM: Math.round(d),
            area: b.name,
            baseId: b.id,
            source: "osm",
          });
        }
        days[dayIdx].items[itemIdx] = { ...days[dayIdx].items[itemIdx], placeId };
        if (days[dayIdx].type === "normal" && !days[dayIdx].items.some((x) => x.placeId && x.role === "anchor")) {
          days[dayIdx].items[itemIdx] = { ...days[dayIdx].items[itemIdx], role: "anchor" };
        }
      }
    }
  }

  // 4. comida perto das âncoras (até 3 grupos por base) em lotes paralelos de 4 e refeições encaixadas pelo código
  onProgress({ step: "places", status: "running" });
  const foodDeadline = Date.now() + budgetMs;
  const attractionsUsed = attractionBudgets.reduce((n, b) => n + b.used, 0);
  const foodBudget = new SearchBudget(TRIP_SEARCHES - attractionsUsed);
  const foodByBase = new Map<string, Place[]>(bases.map((b) => [b.id, []]));
  const foodTasks: Array<{ base: Base; center: LatLng; radiusM: number; query?: string }> = [];
  for (const b of bases) {
    const anchors = days
      .filter((d) => d.base === b.id)
      .flatMap((d) => d.items)
      .filter((it) => it.role === "anchor" && it.placeId)
      .map((it) => byId.get(it.placeId!)!);
    const prefFoodQuery = profile.food?.likes?.[0]
      ? w.foodQueryLike(profile.food.likes[0])
      : profile.food?.restrictions?.some((x) => /vegetari|vegan|sem carne|no meat/i.test(x))
        ? w.foodQueryVeg
        : undefined;
    const groups = groupAnchors(anchors);
    if (!groups.length && foodBudget.remaining > 0) {
      const area = b.areas[b.chosenArea];
      const stay = b.chosenStay !== null ? area?.stays[b.chosenStay] : undefined;
      const center =
        stay?.latitude !== undefined && stay?.longitude !== undefined
          ? { latitude: stay.latitude, longitude: stay.longitude }
          : area
            ? { latitude: area.latitude, longitude: area.longitude }
            : { latitude: b.latitude, longitude: b.longitude };
      groups.push({ center, radiusM: MAX_FOOD_RADIUS_M });
    }
    for (const [gi, g] of groups.entries()) {
      foodTasks.push({
        base: b,
        center: g.center,
        radiusM: g.radiusM,
        ...(gi > 0 && prefFoodQuery ? { query: prefFoodQuery } : {}),
      });
    }
  }
  const groupCount = foodTasks.length;
  for (let s = 0; s < foodTasks.length; s += 4) {
    const batch = foodTasks.slice(s, s + 4);
    const results = await Promise.all(
      batch.map((t) =>
        findFood({ ...t.center, radiusM: t.radiusM, limit: FOOD_LIMIT, ...(t.query ? { query: t.query } : {}) }, ctx(foodBudget, foodDeadline)),
      ),
    );
    signal?.throwIfAborted();
    for (const [bi, r] of results.entries()) {
      const b = batch[bi].base;
      const found = foodByBase.get(b.id)!;
      for (const p of r.places) {
        const known = byId.get(p.id);
        if (known) {
          // restaurante do catálogo da viagem achado de novo perto destas âncoras volta a ser opção (os já usados ficam de fora)
          if (catalogIds.has(p.id) && isMealKind(known.kind) && sameCityBase(known.baseId, b.id) && !found.includes(known)) found.push(known);
          continue;
        }
        const place = { ...p, area: b.name, baseId: b.id };
        byId.set(p.id, place);
        found.push(place);
      }
    }
  }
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
  onProgress({ step: "check", status: "done", ...(warnings.length && { detail: warnings.join(" ") }) });

  return {
    days: checked,
    places: finalPlaces,
    overview: planOverview ?? { why: "", neighborhoods: [], checklist: [] },
    ...(planCosts && { costs: planCosts }),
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
