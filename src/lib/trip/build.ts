import { generateText, Output, type LanguageModel } from "ai";
import { missingText } from "@/lib/chat/readiness";
import type { Base, TripFrame } from "@/lib/frame/schema";
import { missingForItinerary, type TravelerProfile } from "@/lib/profile";
import { findAttractions, findFood } from "@/lib/sources/attractions";
import { enrichTripImages } from "@/lib/sources/images";
import { SearchBudget } from "@/lib/sources/serpapi";
import { getClimate } from "@/lib/tools/climate";
import { geocode } from "@/lib/tools/geocode";
import { haversineM, type LatLng, type Place } from "@/lib/tools/places";
import { currencyOf, orderRange } from "./budget";
import { FRAME_REQUIRED } from "./body";
import { buildBrief } from "./brief";
import { dayPlan, type PlannedDay } from "./days";
import { assignMeals, isMealKind, MEAL_RADIUS_M } from "./meals";
import { PlanSchema, type Day, type Item, type Plan, type ProgressEvent, type Trip } from "./schema";
import { newTripId } from "./store";

export class TripInputError extends Error {}

const WALK_M_PER_MIN = 80;
export const MAX_DAYS = 14;

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function monthFromProfile(profile: TravelerProfile): number | null {
  const iso = profile.when?.startDate?.match(/^\d{4}-(\d{2})/);
  if (iso) return Number(iso[1]);
  const m = profile.when?.month ? norm(profile.when.month) : "";
  const i = MONTHS.findIndex((name) => m.includes(norm(name)));
  return i >= 0 ? i + 1 : null;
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
const FREE_OR_MEAL_TITLE_RE = /\b(livre|descanso|almo[cç]o|jantar|caf[eé] da manh[aã])\b/i;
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

const PACE: Record<NonNullable<TravelerProfile["pacing"]>, { label: string; rule: string }> = {
  slow: { label: "tranquilo", rule: "1 âncora + 1 secundária" },
  balanced: { label: "moderado", rule: "2 âncoras" },
  intense: { label: "intenso", rule: "3 âncoras" },
};

const MODE: Record<TripFrame["legs"][number]["mode"], string> = {
  flight: "Avião",
  train: "Trem",
  bus: "Ônibus",
  car: "Carro",
  ferry: "Balsa",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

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

const DIRS = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"] as const;

function compass(from: LatLng, to: LatLng): string {
  const dLat = to.latitude - from.latitude;
  const dLng = (to.longitude - from.longitude) * Math.cos(((from.latitude + to.latitude) / 2) * (Math.PI / 180));
  if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return "";
  const deg = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
  return DIRS[Math.round(deg / 45) % 8];
}

function zoneLabels(list: Place[], origin: LatLng): Map<string, { zone: string; distM: number; dir: string }> {
  const sorted = [...list].sort((a, b) => haversineM(origin, a) - haversineM(origin, b));
  const seeds: LatLng[] = [];
  const out = new Map<string, { zone: string; distM: number; dir: string }>();
  for (const p of sorted) {
    let idx = seeds.findIndex((s) => haversineM(s, p) <= FOOD_GROUP_M);
    if (idx < 0) {
      idx = seeds.length;
      seeds.push({ latitude: p.latitude, longitude: p.longitude });
    }
    const zone = idx < 26 ? `Zona ${String.fromCharCode(65 + idx)}` : `Zona ${idx + 1}`;
    out.set(p.id, { zone, distM: Math.round(haversineM(origin, p)), dir: compass(origin, p) });
  }
  return out;
}

function formatDist(distM: number, dir: string, refLabel: string): string {
  const d = distM < 1000 ? `${Math.max(50, Math.round(distM / 50) * 50)} m` : `${(distM / 1000).toFixed(1)} km`;
  return `${d}${dir ? ` ${dir}` : ""} ${refLabel}`;
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const WEEKDAY_PT = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"] as const;
const WEEKDAY_SHORT: Record<string, string> = { sun: "dom", mon: "seg", tue: "ter", wed: "qua", thu: "qui", fri: "sex", sat: "sáb" };

function dayCalendar(startIso: string, n: number): { dateLabel: string; weekdayKey: string; weekdayPt: string } | null {
  const m = startIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n - 1));
  const wd = d.getUTCDay();
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return { dateLabel: `${dd}/${mm}`, weekdayKey: WEEKDAY_KEYS[wd], weekdayPt: WEEKDAY_PT[wd] };
}

function attractionLine(alias: string, p: Place, geo?: { zone: string; distM: number; dir: string }, refLabel = "do centro", isAnchorMatch = false) {
  const rating = p.rating !== undefined ? ` | nota ${p.rating}${p.reviews !== undefined ? ` (${p.reviews} avaliações)` : ""}` : "";
  const cuisine = p.cuisine ? ` | ${p.cuisine}` : "";
  const placeGeo = geo ? ` | ${geo.zone} · ${formatDist(geo.distM, geo.dir, refLabel)}` : "";
  const closed = p.closedDays?.length ? ` | fecha ${p.closedDays.map((k) => WEEKDAY_SHORT[k] ?? k).join(", ")}` : "";
  const hours = p.openingHours ? ` | Horário: ${p.openingHours}` : "";
  const desc = p.description ? ` | ${p.description.slice(0, 120)}` : "";
  const star = isAnchorMatch ? " | ★ destaque do esqueleto" : "";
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
}): { prompt: string; aliasToPlace: Map<string, Place> } {
  const { frame, days, profile } = o;
  const baseName = new Map(frame.bases.map((b) => [b.id, b.name]));
  const legs = legsByDay(frame, days);
  const aliasToPlace = new Map<string, Place>();
  let seq = 1;
  const dayLines = days.map((d) => {
    const leg = legs.get(d.n);
    const cal = dayCalendar(frame.dates.start, d.n);
    const when = cal ? ` (${cal.dateLabel}, ${cal.weekdayPt})` : "";
    const how = leg ? ` (${MODE[leg.mode]} ${leg.from} → ${leg.to}${leg.durationMin ? `, ~${Math.round(leg.durationMin / 60)} h` : ""})` : "";
    return `- Dia ${d.n}${when} — ${baseName.get(d.base) ?? d.base} — ${d.type}${how}`;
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
      ? `Hospedagem escolhida: ${stay.name}${area ? ` (bairro ${area.name})` : ""}`
      : area
        ? `Bairro escolhido: ${area.name}`
        : "";
    const zones = zoneLabels(list, origin);
    const refLabel = stay || area ? "da hospedagem" : "do centro";
    const normAnchors = b.anchors.map(norm).filter(Boolean);
    const isAnchorMatch = (name: string) => {
      const n = norm(name);
      return normAnchors.some((a) => n.includes(a) || a.includes(n));
    };
    const lines = list.map((p) => {
      const alias = `P${seq++}`;
      aliasToPlace.set(alias, p);
      return attractionLine(alias, p, zones.get(p.id), refLabel, isAnchorMatch(p.name));
    });
    return [
      `### ${b.name} (${b.id})`,
      stayLine,
      b.anchors.length ? `Âncoras sugeridas no esqueleto: ${b.anchors.join(", ")}` : "",
      b.dayTrips.length ? `Bate-voltas possíveis (dia "daytrip"): ${b.dayTrips.join(", ")}` : "",
      lines.length ? lines.join("\n") : "(nenhuma atração encontrada — use tempo livre)",
    ]
      .filter(Boolean)
      .join("\n");
  });
  const pace = PACE[profile.pacing ?? "balanced"];
  const smallChild = frame.people.childrenAges.some((a) => a < 6);
  const freeHalf =
    smallChild || profile.pacing === "slow"
      ? `\n- Inclua um meio dia livre a cada ~4 dias (um período sem atração, placeId null), ${smallChild ? "porque há criança pequena" : "pelo ritmo tranquilo"}.`
      : "";
  const avoidLine = profile.avoid?.length ? `\nEvitar estritamente: ${profile.avoid.join(", ")}.` : "";
  const usedLine = o.alreadyUsedTitles?.length
    ? `\n- Lugares/passeios já usados nos dias anteriores (NÃO repita em nenhum dia deste bloco): ${o.alreadyUsedTitles.join(", ")}.`
    : "";
  const prompt = `Monte o roteiro de ${days.length} dia(s) em cima do esqueleto aprovado, pensando PRIMEIRO nas melhores atrações e passeios para ESTE viajante e encaixando-os nos dias certos. As refeições NÃO são com você: o código encaixa café, almoço e jantar perto das âncoras.${usedLine}

Dossiê do viajante:
${o.brief}${avoidLine}

Clima típico: ${o.climateLine}

Plano de dias (fixo: não mude a ordem nem a base — confira o dia da semana para não agendar lugar fechado):
${dayLines.join("\n")}

Atrações reais por base (use o código curto exato como "P1", "P2" em placeId, nos dias da base delas):
${baseBlocks.join("\n\n")}

Regras de curadoria e logística:
- Exatamente ${days.length} dia(s), com o mesmo "n" do plano.
- Prioridade máxima às atrações: em TODO dia intermediário (do Dia 2 até o penúltimo dia, inclusive em dias de troca de base entre cidades), preencha NO MÍNIMO 2 atrações ou visitas reais da lista (${pace.rule}). Nunca devolva dia intermediário vazio ("free") se ainda há atrações reais disponíveis.${freeHalf}
- Confira datas e funcionamento: respeite o dia da semana e qualquer aviso "fecha ..." ou "Horário:" na lista (ex.: não coloque museu fechado às segundas na segunda-feira).
- type: num dia "travel" devolva "travel". Num dia "normal" devolva "normal", "daytrip" (bate-volta da lista da base) ou "free" (apenas se realmente não houver atrações).
- Coesão geográfica (MUITO importante): agrupe no mesmo dia paradas da MESMA Zona (ex.: manhã e tarde na Zona A, ou zonas vizinhas). Nunca mande o viajante cruzar a cidade sem motivo. No início ou fim do dia, dê preferência a lugares mais perto da hospedagem.
- Dia de chegada (Dia 1) e partida (último dia): o trecho é o do esqueleto; no máximo uma atividade leve (role "secondary") perto da hospedagem ou da chegada. Em dias de troca de base no meio da viagem, inclua ao menos 2 atrações reais (antes de partir ou ao chegar na nova base).
- slot só morning, afternoon, sunset ou evening. Nada de restaurante, café ou almoço nos itens.
- time: informe horário sugerido no formato "HH:MM" (ex.: "09:30", "14:30") quando abertura, hora marcada ou luz do pôr do sol importarem; deixe null quando o horário puder ser livre.
- Não repita atração na viagem. Use sempre o código curto ("P1", "P2"...) em placeId. Sem atração adequada, use placeId null.
- title e summary do dia: dê títulos memoráveis com bairro, clima ou ritmo do dia (ex.: "Alfama pelas vielas e miradouros no pôr do sol"), nunca genéricos como "Dia 2".
- note: 1 a 2 frases vivas e específicas para ESTE viajante — explique por que o lugar combina com o grupo, o que observar lá e por que vale o passeio.
- durationMin: tempo realista no lugar.
- tip: inclua uma dica prática concreta em TODA âncora (se precisa comprar ingresso antecipado / horário marcado, melhor horário para evitar fila, teleférico/passe ou ponto de vista).
- price: ingresso estimado por pessoa, em faixa, na moeda ${currencyOf(profile)} (0–0 se grátis); null sem lugar.
- Nunca cite lugar que não esteja na lista. Nada de notas nem horários de funcionamento inventados.
- Textos em português do Brasil.
- overview.why: 2 frases sobre a lógica da viagem. neighborhoods: os bairros escolhidos no esqueleto, com o motivo. checklist: 3 a 6 itens práticos específicos para o destino e para o roteiro (ex.: deslocamento aeroporto–bairro, passe de transporte local, reservas antecipadas para as âncoras escolhidas).
- overview.essentials: preencha TODOS os 7 campos de preparação prática com detalhes concretos para ESTE destino, origem, mês/clima e roteiro (nada genérico): documents (visto/passaporte/vacina/seguro), money (moeda, cartão, impostos e gorjeta típica), connectivity (tomada/voltagem e chip/eSIM), gettingAround (aeroporto→bairro, transporte público/estacionamento/pedágio), packing (roupa certa para o clima real e passeios), safetyAndEtiquette (cuidados reais de segurança e etiqueta local), bookings (o que reservar antes e com quanta antecedência).`;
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
  if (missingForItinerary(profile).length) throw new TripInputError(`Falta no perfil: ${missingText(profile)}.`);

  const planned = dayPlan(frame).slice(0, MAX_DAYS);
  const baseIds = [...new Set(planned.map((d) => d.base))];
  const bases = baseIds.map((id) => frame.bases.find((b) => b.id === id)).filter((b): b is Base => !!b);
  const baseById = new Map(bases.map((b) => [b.id, b]));
  const brief = buildBrief(profile, opts.userTexts ?? []);
  const budgetMs = opts.placesBudgetMs ?? PLACES_BUDGET_MS;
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
    overpassOpts: { deadline },
  });

  // 1. atrações por base + 2. clima da primeira base (em paralelo)
  onProgress({ step: "areas", status: "running" });
  const attractionsDeadline = Date.now() + budgetMs;
  const byBase = new Map<string, Place[]>();
  const byId = new Map<string, Place>();
  const notes: string[] = [];
  const sameCityBase = (aId?: string, bId?: string): boolean => {
    if (!aId || !bId) return false;
    if (aId === bId) return true;
    const a = baseById.get(aId);
    const b = baseById.get(bId);
    return !!a && !!b && (norm(a.name) === norm(b.name) || haversineM(a, b) <= 20_000);
  };
  const month = Number(frame.dates.start.match(/^\d{4}-(\d{2})/)?.[1]) || monthFromProfile(profile);
  const first = bases[0];
  const climatePromise = month && first ? getClimate({ latitude: first.latitude, longitude: first.longitude, month }, fetchImpl, now) : null;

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
    byBase.set(b.id, own);
  }
  const attractions = [...byId.values()];
  onProgress({
    step: "areas",
    status: attractions.length ? "done" : "failed",
    detail: [`${plural(attractions.length, "atração", "atrações")} em ${plural(bases.length, "base", "bases")}`, ...notes].join(". "),
  });

  // 2. clima (resultado da busca iniciada junto com as atrações)
  onProgress({ step: "climate", status: "running" });
  let climate: Trip["climate"] = null;
  if (climatePromise) {
    const c = await climatePromise;
    if (c.ok) climate = c;
    onProgress({ step: "climate", status: c.ok ? "done" : "failed", detail: c.ok ? `${c.avgHighC}° / ${c.avgLowC}°` : c.error });
  } else {
    onProgress({ step: "climate", status: "done", detail: "Sem mês definido; o clima fica de fora." });
  }

  // 3. plano (modelo): em blocos de até CHUNK_DAYS dias para manter a mesma riqueza até o fim; refeições ficam com o código
  onProgress({ step: "plan", status: "running" });
  const climateLine = climate
    ? `máximas ~${climate.avgHighC} °C, mínimas ~${climate.avgLowC} °C, chuva em ${Math.round(climate.rainyDayShare * 100)}% dos dias (média ${climate.years.join("–")})`
    : "desconhecido";
  const chunks: PlannedDay[][] = [];
  for (let start = 0; start < planned.length; start += CHUNK_DAYS) {
    chunks.push(planned.slice(start, start + CHUNK_DAYS));
  }
  const chunkUsedIds = new Set<string>();
  const chunkUsedTitles: string[] = [];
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
    if (ci === 0) {
      const built = planPrompt({
        brief,
        climateLine,
        frame,
        days: chunk,
        bases: chunkBases,
        attractions: chunkAttractions,
        profile,
      });
      const { output } = await generateText({
        model,
        output: Output.object({ schema: PlanSchema }),
        prompt: built.prompt,
        maxRetries: 1,
        providerOptions: { google: { thinkingConfig: { thinkingLevel: "medium" } } },
      });
      planOverview = output.overview;
      planCosts = output.costs;
      planDaysOut.push(...output.days);
      for (const d of output.days) {
        aliasesByModelDay.set(d, built.aliasToPlace);
        for (const it of d.items) {
          const resolved = it.placeId ? (built.aliasToPlace.get(it.placeId.trim().toUpperCase())?.id ?? it.placeId) : null;
          if (resolved) chunkUsedIds.add(resolved);
          if (it.title && !FREE_OR_MEAL_TITLE_RE.test(it.title)) chunkUsedTitles.push(it.title);
        }
      }
    } else {
      const built = planPrompt({
        brief,
        climateLine,
        frame,
        days: chunk,
        bases: chunkBases,
        attractions: chunkAttractions,
        profile,
        alreadyUsedTitles: chunkUsedTitles,
      });
      const { output } = await generateText({
        model,
        output: Output.object({ schema: ChunkPlanSchema }),
        prompt: built.prompt,
        maxRetries: 1,
        providerOptions: { google: { thinkingConfig: { thinkingLevel: "medium" } } },
      });
      planDaysOut.push(...output.days);
      for (const d of output.days) {
        aliasesByModelDay.set(d, built.aliasToPlace);
        for (const it of d.items) {
          const resolved = it.placeId ? (built.aliasToPlace.get(it.placeId.trim().toUpperCase())?.id ?? it.placeId) : null;
          if (resolved) chunkUsedIds.add(resolved);
          if (it.title && !FREE_OR_MEAL_TITLE_RE.test(it.title)) chunkUsedTitles.push(it.title);
        }
      }
    }
  }
  const plan: Plan = {
    days: planDaysOut,
    overview: planOverview ?? { why: "", neighborhoods: [], checklist: [] },
    ...(planCosts && { costs: planCosts }),
  };
  onProgress({ step: "plan", status: "done" });

  // conferência dos itens do modelo: resolve aliases (P1..Pn), ids exatos e fallback por título; evita dias normais vazios
  const warnings: string[] = [];
  let removed = 0;
  const used = new Set<string>();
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
    let k = plan.days.findIndex((d, j) => d.n === n && !usedModelDays.has(j));
    if (k < 0 && i < plan.days.length && !usedModelDays.has(i)) k = i;
    if (k < 0) return undefined;
    usedModelDays.add(k);
    return plan.days[k];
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
    const isEndpointTravel = pd.type === "travel" && (i === 0 || i === planned.length - 1);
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
  let days: Day[] = resolvedDays.map(({ pd, md, type: initType, dayItems: initItems }, i) => {
    let type = initType;
    let dayItems = initItems;
    const isInteriorDay = i > 0 && i < resolvedDays.length - 1;
    let placed = dayItems.filter((x) => x.placeId);
    if (isInteriorDay && placed.length < 2) {
      const needed = 2 - placed.length;
      const cal = dayCalendar(frame.dates.start, pd.n);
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
            note: p.description ?? `${p.name} em ${baseById.get(pd.base)?.name ?? pd.base}, selecionado entre os destaques locais.`,
            walkMinFromPrev: null,
            price: null,
            role: placed.length + idx === 0 ? ("anchor" as const) : ("secondary" as const),
            durationMin: 90,
            ...(p.openingHours ? { tip: `Horário: ${p.openingHours}.` } : {}),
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
        warnings.push(`Dia ${pd.n} ficou livre: nenhuma atração da lista.`);
      } else if (placed.length && !placed.some((x) => x.role === "anchor")) {
        placed[0].role = "anchor";
      }
    } else if (isInteriorDay && placed.length && !placed.some((x) => x.role === "anchor")) {
      placed[0].role = "anchor";
    }
    return { n: pd.n, type, base: pd.base, title: md?.title ?? `Dia ${pd.n}`, summary: md?.summary ?? "", items: dayItems };
  });
  if (removed) warnings.unshift(`${plural(removed, "item fora da lista removido", "itens fora da lista removidos")}.`);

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
          const lookup = geocode({ query: c.title }, fetchImpl).then((res) => {
            if (!res.ok) return null;
            return res.candidates
              .map((cand) => ({ cand, d: haversineM(c.base, cand) }))
              .filter((x) => x.d <= AUTO_GROUND_DIST_M)
              .sort((a, b) => a.d - b.d)[0] ?? null;
          });
          return Promise.race([lookup, timeout]);
        }),
      );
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
      ? `restaurantes ${profile.food.likes[0]}`
      : profile.food?.restrictions?.some((x) => /vegetari|vegan|sem carne/i.test(x))
        ? "restaurantes vegetarianos"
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
    for (const [bi, r] of results.entries()) {
      const b = batch[bi].base;
      const found = foodByBase.get(b.id)!;
      for (const p of r.places) {
        if (byId.has(p.id)) continue;
        const place = { ...p, area: b.name, baseId: b.id };
        byId.set(p.id, place);
        found.push(place);
      }
    }
  }
  const foodCount = [...foodByBase.values()].reduce((n, f) => n + f.length, 0);
  const allPlaces = [...byId.values()];
  const mealsUsed = new Set<string>();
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
  days = days.map((d, i) =>
    assignMeals(d, allPlaces, foodByBase.get(d.base!) ?? [], mealsUsed, {
      // café no hotel onde se dormiu na noite anterior (no dia da chegada, não há)
      breakfastIncluded: i > 0 && stayOf(days[i - 1].base!)?.breakfast === true,
      food: profile.food,
      stayPlace: stayAsPlace(d.base),
    }),
  );
  onProgress({
    step: "places",
    status: groupCount && !foodCount ? "failed" : "done",
    detail: groupCount
      ? foodCount
        ? `${plural(foodCount, "lugar para comer", "lugares para comer")} perto das atrações.`
        : "Não achei onde comer perto das atrações; as refeições ficam livres."
      : "Sem atrações para buscar comida perto.",
  });

  // 5. conferência final: caminhada entre paradas, fotos extras para capa/âncoras (apenas em uso real) e avisos
  onProgress({ step: "check", status: "running" });
  const checked = days.map((d) => withWalkTimes(d, byId));
  let finalPlaces = allPlaces;
  let coverImage: string | undefined;
  if (opts.fetchImpl === undefined) {
    const anchorIds = checked.flatMap((d) => d.items).filter((it) => it.role === "anchor" && it.placeId).map((it) => it.placeId!);
    const enriched = await enrichTripImages({ destinationName: profile.destination?.name, places: allPlaces, anchorIds }, fetchImpl);
    finalPlaces = enriched.places;
    coverImage = enriched.coverImage;
  }
  onProgress({ step: "check", status: "done", ...(warnings.length && { detail: warnings.join(" ") }) });

  return {
    id: (opts.newId ?? newTripId)(),
    createdAt: now.toISOString(),
    profile,
    climate,
    ...(coverImage ? { coverImage } : {}),
    places: finalPlaces,
    days: checked,
    overview: plan.overview,
    // com esqueleto os custos vêm do frame; o modelo não é mais perguntado (se mandar mesmo assim, fica guardado)
    ...(plan.costs && {
      costs: {
        flightPerPerson: orderRange(plan.costs.flightPerPerson),
        lodgingPerNight: orderRange(plan.costs.lodgingPerNight),
        foodPerDayPerPerson: orderRange(plan.costs.foodPerDayPerPerson),
        localTransportPerDayPerPerson: orderRange(plan.costs.localTransportPerDayPerPerson),
      },
    }),
    frame,
  };
}
