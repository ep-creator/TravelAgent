import type { LanguageModel } from "ai";
import { z } from "zod";
import { destinationKind, LodgingType, type TravelerProfile } from "@/lib/profile";
import { SearchBudget } from "@/lib/sources/serpapi";
import { haversineM } from "@/lib/tools/places";
import type { Stay } from "@/lib/sources/stays";
import { buildBrief } from "@/lib/trip/brief";
import { orderRange } from "@/lib/trip/budget";
import { MAX_DAYS } from "@/lib/trip/build";
import type { Range } from "@/lib/trip/schema";
import { frameBudget, frameDays } from "./budget";
import {
  buildFlights,
  checkInDates,
  daysBetween,
  addDays,
  freshId,
  slug,
  FRAME_NOTES,
  isExampleNote,
  runPlanner,
  searchStaysFor,
  toBase,
  toLeg,
  type SerpCtx,
  type StaySearch,
  type StayTarget,
} from "./build";
import { parkingNeed } from "@/lib/trip/traveler-rules";
import { FRAME_DEADLINE_MS, framePrompt } from "./propose";
import { FrameError, fixFramePlan, same, type FixContext, type FixedPlan, type FramePlan } from "./rules";
import type { Base, Leg, TripFrame } from "./schema";
import { frameSummary } from "./summary";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";

/** Teto de buscas na SerpApi para um ajuste. */
export const ADJUST_SEARCH_LIMIT = 6;

/** Mudança pedida que não cabe no frame (base, bairro, estadia ou opção inexistente); a mensagem cita as opções válidas. */
export class FrameChangeError extends Error {}

const BaseRef = z.string().min(1).describe("Id ou nome da base (sem distinguir maiúsculas nem acentos)");
const Index = z.number().int().min(0);
/** Índice ou nome (o nome é comparado sem maiúsculas nem acentos). */
const IndexOrName = z.union([Index, z.string().min(1)]);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD");

export const FrameChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nights"), base: BaseRef, nights: z.number().int().min(1) }),
  z.object({ kind: z.literal("removeBase"), base: BaseRef }),
  z.object({
    kind: z.literal("addBase"),
    name: z.string().min(1).describe("Cidade da nova base"),
    nights: z.number().int().min(1),
    after: BaseRef.describe("Base depois da qual a nova entra"),
  }),
  z.object({ kind: z.literal("chooseArea"), base: BaseRef, area: IndexOrName.describe("Índice ou nome do bairro") }),
  z.object({
    kind: z.literal("chooseStay"),
    base: BaseRef,
    area: IndexOrName.describe("Índice ou nome do bairro"),
    stay: IndexOrName.describe("Índice ou nome da estadia"),
  }),
  z.object({ kind: z.literal("stayType"), type: LodgingType }),
  z.object({ kind: z.literal("car"), base: BaseRef, use: z.boolean() }),
  z.object({ kind: z.literal("chooseFlight"), option: z.union([Index, z.enum(["cheapest", "best"])]).describe("Índice da opção ou cheapest/best") }),
  z.object({ kind: z.literal("dates"), start: IsoDate, end: IsoDate }),
  z.object({ kind: z.literal("cheaper") }),
  z.object({
    kind: z.literal("custom"),
    instruction: z.string().trim().min(3).max(300).describe("Pedido livre para ajustar o esqueleto (ex.: trocar transporte para trem, pedir bairro mais boêmio, incluir bate-volta)"),
  }),
]);
export type FrameChange = z.infer<typeof FrameChangeSchema>;

export type AdjustOptions = {
  profile: TravelerProfile;
  userTexts: string[];
  /** Só as mudanças que voltam à planejadora (addBase, cheaper, custom) usam o modelo; as demais dispensam. */
  model?: LanguageModel;
  fetchImpl?: typeof fetch;
  now?: Date;
  budget?: SearchBudget;
  /** Prazo da planejadora e das buscas (padrão FRAME_DEADLINE_MS). */
  deadlineMs?: number;
  /** Só para testes: onde fica o cache e o contador local da SerpApi. */
  cacheDir?: string;
  usageFile?: string;
  /** Parar: a planejadora e as buscas param. */
  signal?: AbortSignal;
};


/** A planejadora renomeou a base (ex.: "Kyoto" por "Quioto") quando a nova fica até esta distância da antiga. */
const RENAME_MAX_M = 20_000;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const money = (r: Range) => (r.low === r.high ? `${r.low}` : `${r.low}–${r.high}`);
const listed = (items: string[], none: string) => (items.length ? items.map((s, i) => `${i} ${s}`).join(", ") : none);

/** O que o ajuste diz (à agente, à planejadora e nas notas), no idioma do esqueleto. */
export const ADJ = {
  pt: {
    flightLabel: { cheapest: "mais barato", best: "melhor" },
    night: ["noite", "noites"] as const,
    none: "nenhum",
    noneOption: "nenhuma",
    noStaysYet: "nenhuma ainda; escolha o bairro para eu buscar",
    cheaper: "Deixe a viagem mais barata: proponha cortes concretos: menos noites em bases caras, bairros mais baratos, voo com escala.",
    noDriving: "A pessoa disse que ninguém vai dirigir; confirme antes de pôr carro.",
    noBase: (ref: string, bases: string) => `Não achei a base '${ref}'. Bases: ${bases}.`,
    noArea: (name: string, base: string, areas: string) => `Não achei o bairro ${name} em ${base}. Bairros: ${areas}.`,
    onlyBaseNights: (base: string, nights: string) => `${base} é a única base e fica com as ${nights} da viagem; para mudar, mude as datas.`,
    maxNights: (base: string, nights: string, days: number) => `${base} pode ter no máximo ${nights} nesta viagem de ${days} dias; para mais, mude as datas ou tire uma base.`,
    needsModel: "Esta mudança precisa da planejadora (IA) e ela não está disponível agora.",
    noDestination: "Falta o destino no perfil; sem ele não dá para conferir as bases.",
    noStay: (ref: string, area: string, base: string, valid: string) => `Não achei a estadia ${ref} em ${area} (${base}). Estadias: ${valid}.`,
    noFlight: (ref: string, valid: string) => `Não achei a opção de voo ${ref}. Opções: ${valid}.`,
    badDate: (d: string) => `A data ${d} não existe; use AAAA-MM-DD.`,
    badRange: (a: string, b: string) => `Datas inválidas: ${a} a ${b}. A volta precisa ser no mesmo dia ou depois da ida.`,
    past: (a: string, today: string) => `A ida (${a}) já passou; escolha uma data a partir de hoje (${today}).`,
    onlyBase: (base: string) => `${base} é a única base; não dá para tirar. Para trocar de cidade, acrescente outra base antes.`,
    replan: (summary: string, request: string) => `Já existe um esqueleto desta viagem:
${summary}

Pedido da pessoa: ${request}
Devolva o esqueleto COMPLETO com o pedido aplicado. Mantenha as bases, os bairros e os trechos que o pedido não muda, com os mesmos nomes.`,
    missingAdded: (name: string) => `A planejadora não incluiu ${name}; tente de novo.`,
    otherPosition: (name: string, after: string) => `${name} ficou em outra posição, não logo depois de ${after}.`,
    carAsked: "A pessoa pediu carro aqui.",
    carDeclined: "A pessoa preferiu sem carro.",
    baseExists: (name: string, bases: string) => `Já existe a base '${name}'. Bases: ${bases}.`,
    addBase: (name: string, nights: string, after: string) =>
      `Acrescente a base ${name} com ${nights}, logo depois de ${after}. Tire as noites das outras bases para a soma continuar fechando.`,
  },
  en: {
    flightLabel: { cheapest: "cheapest", best: "best" },
    night: ["night", "nights"] as const,
    none: "none",
    noneOption: "none",
    noStaysYet: "none yet; choose the neighborhood so I can search",
    cheaper: "Make the trip cheaper: propose concrete cuts: fewer nights at expensive bases, cheaper neighborhoods, a flight with a layover.",
    noDriving: "The person said nobody will drive; confirm before adding a car.",
    noBase: (ref: string, bases: string) => `Couldn't find the base '${ref}'. Bases: ${bases}.`,
    noArea: (name: string, base: string, areas: string) => `Couldn't find the neighborhood ${name} in ${base}. Neighborhoods: ${areas}.`,
    onlyBaseNights: (base: string, nights: string) => `${base} is the only base and keeps the trip's ${nights}; to change that, change the dates.`,
    maxNights: (base: string, nights: string, days: number) => `${base} can have at most ${nights} on this ${days}-day trip; for more, change the dates or remove a base.`,
    needsModel: "This change needs the planner (AI) and it isn't available right now.",
    noDestination: "The profile has no destination; without it the bases can't be checked.",
    noStay: (ref: string, area: string, base: string, valid: string) => `Couldn't find the stay ${ref} in ${area} (${base}). Stays: ${valid}.`,
    noFlight: (ref: string, valid: string) => `Couldn't find the flight option ${ref}. Options: ${valid}.`,
    badDate: (d: string) => `The date ${d} doesn't exist; use YYYY-MM-DD.`,
    badRange: (a: string, b: string) => `Invalid dates: ${a} to ${b}. The return must be on the same day as the departure or later.`,
    past: (a: string, today: string) => `The departure (${a}) has already passed; pick a date from today (${today}) on.`,
    onlyBase: (base: string) => `${base} is the only base; it can't be removed. To switch cities, add another base first.`,
    replan: (summary: string, request: string) => `A trip outline for this trip already exists:
${summary}

The person's request: ${request}
Return the COMPLETE outline with the request applied. Keep the bases, neighborhoods and legs the request doesn't change, with the same names.`,
    missingAdded: (name: string) => `The planner didn't include ${name}; try again.`,
    otherPosition: (name: string, after: string) => `${name} ended up in a different position, not right after ${after}.`,
    carAsked: "The person asked for a car here.",
    carDeclined: "The person preferred no car.",
    baseExists: (name: string, bases: string) => `The base '${name}' already exists. Bases: ${bases}.`,
    addBase: (name: string, nights: string, after: string) =>
      `Add the base ${name} with ${nights}, right after ${after}. Take the nights from the other bases so the total still adds up.`,
  },
} satisfies Record<Locale, unknown>;

/** Os textos no idioma do esqueleto (ausente = português). */
export const adj = (frame: TripFrame) => ADJ[localeOrDefault(frame.lang)];

export function baseIndex(frame: TripFrame, ref: string): number {
  const i = frame.bases.findIndex((b) => b.id === ref || same(b.id, ref) || same(b.name, ref));
  if (i < 0) throw new FrameChangeError(adj(frame).noBase(ref, frame.bases.map((b) => b.name).join(", ")));
  return i;
}

/** Índice do bairro pelo índice ou pelo nome; inexistente → FrameChangeError com os bairros. */
function areaIndex(base: Base, ref: number | string, L: (typeof ADJ)[Locale]): number {
  const i = typeof ref === "number" ? ref : base.areas.findIndex((a) => same(a.name, ref));
  if (!base.areas[i]) {
    const name = typeof ref === "number" ? `${ref}` : `'${ref}'`;
    throw new FrameChangeError(L.noArea(name, base.name, listed(base.areas.map((a) => a.name), L.none)));
  }
  return i;
}

/** Troca a base `i` (cópia rasa do frame e das bases). */
const withBase = (frame: TripFrame, i: number, patch: Partial<Base>): TripFrame => ({
  ...frame,
  bases: frame.bases.map((b, k) => (k === i ? { ...b, ...patch } : b)),
});

const addNote = (notes: string[], note: string) => (notes.includes(note) ? notes : [...notes, note]);

/** Noites da base `i` viram `nights`; a diferença sai (ou entra) na última outra base, e as anteriores cedem se ela chegar a 1. */
function setNights(frame: TripFrame, i: number, nights: number): TripFrame {
  const target = frameDays(frame) - 1;
  const others = frame.bases.length - 1;
  const max = target - others;
  if (nights > max || (others === 0 && nights !== target)) {
    const base = frame.bases[i].name;
    const L = adj(frame);
    throw new FrameChangeError(
      others === 0
        ? L.onlyBaseNights(base, plural(target, L.night[0], L.night[1]))
        : L.maxNights(base, plural(max, L.night[0], L.night[1]), frameDays(frame)),
    );
  }
  const all = shiftNights(frame.bases.map((b) => b.nights), i, nights, target);
  return { ...frame, bases: frame.bases.map((b, k) => ({ ...b, nights: all[k] })) };
}

/** A posição `i` fica com `value`; a diferença sai (ou entra) na última outra posição, e as anteriores cedem até 1. */
export function shiftNights(nights: number[], i: number, value: number, target: number): number[] {
  const all = [...nights];
  all[i] = value;
  let diff = all.reduce((a, n) => a + n, 0) - target;
  for (let k = all.length - 1; k >= 0 && diff !== 0; k--) {
    if (k === i) continue;
    const next = Math.max(1, all[k] - diff);
    diff -= all[k] - next;
    all[k] = next;
  }
  return all;
}

/** Casa, na ordem, cada nome com a próxima base de mesmo nome: cidade repetida (Tóquio → Quioto → Tóquio) não colide. */
function inOrder(olds: Base[], names: string[]): Base[] {
  let at = 0;
  return names.map((name) => {
    const k = olds.findIndex((b, i) => i >= at && same(b.name, name));
    if (k < 0) throw new FrameError(`Perdi a base ${name} ao conferir o esqueleto; tente de novo.`);
    at = k + 1;
    return olds[k];
  });
}

/** O plano que corresponde ao frame atual, para passar de novo por `fixFramePlan`. */
function planFromFrame(frame: TripFrame): FramePlan {
  const zero = { low: 0, high: 0 };
  return {
    bases: frame.bases.map((b) => ({
      name: b.name,
      latitude: b.latitude,
      longitude: b.longitude,
      nights: b.nights,
      why: b.why,
      anchors: b.anchors,
      dayTrips: b.dayTrips,
      areas: b.areas.map((a) => ({ name: a.name, latitude: a.latitude, longitude: a.longitude, why: a.why })),
    })),
    legs: frame.legs.map((l) => ({ from: l.from, to: l.to, mode: l.mode, why: l.why ?? "", costPerPerson: l.costPerPerson ?? zero })),
    car: frame.bases.map((b) => ({ base: b.name, use: frame.car.perBase[b.id]?.use ?? false, why: frame.car.perBase[b.id]?.why ?? "" })),
    iata: frame.iata,
    estimates: { flightPerPerson: zero, ...frame.estimates },
  };
}

function fixContext(frame: TripFrame, profile: TravelerProfile, days: number): FixContext {
  const dest = profile.destination;
  if (!dest) throw new FrameChangeError(adj(frame).noDestination);
  const ages = frame.people.childrenAges;
  return {
    days,
    destination: dest,
    kind: destinationKind(dest),
    pacing: profile.pacing,
    youngestChild: ages.length ? Math.min(...ages) : undefined,
    driving: profile.driving,
    origin: frame.legs[0]?.from ?? profile.origin,
    locale: localeOrDefault(frame.lang),
  };
}

/** Trechos conferidos viram trechos do frame; os que já existiam mantêm a duração e a origem do custo. */
function mergeLegs(frame: TripFrame, legs: FixedPlan["legs"]): Leg[] {
  return legs.map((l) => {
    const old = frame.legs.find((o) => same(o.from, l.from) && same(o.to, l.to) && o.mode === l.mode);
    const leg = toLeg(l, old?.durationMin);
    if (old?.costPerPerson && !l.costPerPerson) leg.costPerPerson = old.costPerPerson;
    return leg;
  });
}

type Ctx = {
  profile: TravelerProfile;
  opts: AdjustOptions;
  serp: SerpCtx;
  deadline: number;
};

/** O estacionamento que a base exige, com o carro que o esqueleto prevê para ela. */
function parkingFor(frame: TripFrame, base: { id: string; name: string }, c: Ctx, carUse = frame.car.perBase[base.id]?.use ?? false) {
  return parkingNeed(c.profile, base, carUse);
}

function staySearch(frame: TripFrame, c: Ctx, type = c.profile.lodging?.type ?? "hotel"): StaySearch {
  return {
    people: frame.people,
    type,
    breakfast: c.profile.lodging?.breakfast,
    currency: frame.currency,
    targetNightly: frame.estimates.nightly,
    deadline: c.deadline,
    serp: c.serp,
  };
}

/** Nota da cota ou do teto de buscas, quando a busca bateu nele. */
function searchNotes(frame: TripFrame, notes: string[], r: { quotaHit: boolean; limitHit: boolean; skipped: string[] }): string[] {
  const N = FRAME_NOTES[localeOrDefault(frame.lang)];
  let out = notes;
  if (r.quotaHit) out = addNote(out, N.quota);
  else if (r.limitHit) out = addNote(out, N.limit);
  if (r.skipped.length) out = addNote(out, N.skipped(r.skipped.join(", ")));
  return out;
}

/** Refaz a hospedagem do bairro escolhido de cada base (os outros bairros ficam vazios, para buscar quando escolhidos). */
async function researchChosenAreas(frame: TripFrame, c: Ctx, type?: StaySearch["type"]): Promise<TripFrame> {
  const checkIns = checkInDates(frame.dates.start, frame.bases.map((b) => b.nights));
  // base sem bairro (não deveria acontecer) fica de fora da busca
  const searched = frame.bases.map((b, i) => i).filter((i) => frame.bases[i].areas[frame.bases[i].chosenArea]);
  const targets: StayTarget[] = searched.map((i) => {
    const b = frame.bases[i];
    return { city: b.name, area: b.areas[b.chosenArea], checkIn: checkIns[i], nights: b.nights, parking: parkingFor(frame, b, c) };
  });
  const found = await searchStaysFor(targets, staySearch(frame, c, type));
  const bases = frame.bases.map((b, i) => {
    const at = searched.indexOf(i);
    if (at < 0) return b;
    const stays = found.stays[at] ?? [];
    return { ...b, areas: b.areas.map((a, ai) => ({ ...a, stays: ai === b.chosenArea ? stays : [] })), chosenStay: stays.length ? 0 : null };
  });
  return { ...frame, bases, notes: searchNotes(frame, frame.notes, found) };
}

async function chooseArea(frame: TripFrame, i: number, ref: number | string, c: Ctx): Promise<TripFrame> {
  const base = frame.bases[i];
  const area = areaIndex(base, ref, adj(frame));
  if (base.areas[area].stays.length) {
    // o bairro que já está escolhido mantém a estadia escolhida
    if (area === base.chosenArea) return frame;
    return withBase(frame, i, { chosenArea: area, chosenStay: 0 });
  }
  const checkIn = checkInDates(frame.dates.start, frame.bases.map((b) => b.nights))[i];
  const found = await searchStaysFor([{ city: base.name, area: base.areas[area], checkIn, nights: base.nights, parking: parkingFor(frame, base, c) }], staySearch(frame, c));
  const stays = found.stays[0] ?? [];
  const next = withBase(frame, i, {
    areas: base.areas.map((a, ai) => (ai === area ? { ...a, stays } : a)),
    chosenArea: area,
    chosenStay: stays.length ? 0 : null,
  });
  return { ...next, notes: searchNotes(frame, frame.notes, found) };
}

function chooseStay(frame: TripFrame, i: number, areaRef: number | string, stayRef: number | string): TripFrame {
  const base = frame.bases[i];
  const L = adj(frame);
  const area = areaIndex(base, areaRef, L);
  const stays = base.areas[area].stays;
  const stay = typeof stayRef === "number" ? stayRef : stays.findIndex((s) => same(s.name, stayRef));
  if (!stays[stay]) {
    const valid = listed(
      stays.map((s) => s.name),
      L.noStaysYet,
    );
    throw new FrameChangeError(L.noStay(typeof stayRef === "number" ? `${stayRef}` : `'${stayRef}'`, base.areas[area].name, base.name, valid));
  }
  return withBase(frame, i, { chosenArea: area, chosenStay: stay });
}

function chooseFlight(frame: TripFrame, option: number | "cheapest" | "best"): TripFrame {
  const options = frame.flights.options;
  const index = typeof option === "number" ? option : options.findIndex((o) => o.label === option);
  if (!options[index]) {
    const L = adj(frame);
    const valid = options.map((o, k) => `${k} ${L.flightLabel[o.label]} (${money(o.price)} ${frame.currency})`).join(", ") || L.noneOption;
    throw new FrameChangeError(L.noFlight(typeof option === "number" ? `${option}` : L.flightLabel[option], valid));
  }
  return { ...frame, flights: { ...frame.flights, chosen: index } };
}

/** Voo de reserva por pessoa, a partir do preço que o frame já tem. */
function flightFallback(frame: TripFrame): Range {
  const option = frame.flights.options[frame.flights.chosen] ?? frame.flights.options[0];
  const n = Math.max(1, frame.people.adults + frame.people.children);
  const price = option ? orderRange(option.price) : { low: 0, high: 0 };
  return { low: Math.round(price.low / n), high: Math.round(price.high / n) };
}

/** Data AAAA-MM-DD que existe no calendário (2026-02-31 não). */
const realDate = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && addDays(d, 0) === d;

async function changeDates(frame: TripFrame, start: string, end: string, c: Ctx): Promise<TripFrame> {
  const L = adj(frame);
  const N = FRAME_NOTES[localeOrDefault(frame.lang)];
  for (const d of [start, end]) {
    if (!realDate(d)) throw new FrameChangeError(L.badDate(d));
  }
  if (end < start) throw new FrameChangeError(L.badRange(start, end));
  const today = (c.opts.now ?? new Date()).toISOString().slice(0, 10);
  if (start < today) throw new FrameChangeError(L.past(start, today));
  const asked = daysBetween(start, end);
  const days = Math.min(asked, MAX_DAYS);
  const lastDay = addDays(start, days - 1);
  // as noites passam pela conferência: a última base absorve a diferença
  const { plan, warnings } = fixFramePlan(planFromFrame(frame), fixContext(frame, c.profile, days));
  const kept = inOrder(frame.bases, plan.bases.map((p) => p.name));
  const ids = new Set(kept.map((b) => b.id));
  let next: TripFrame = {
    ...frame,
    dates: { start, end: lastDay, example: false },
    bases: kept.map((b, k) => ({ ...b, nights: plan.bases[k].nights })),
    // viagem mais curta pode perder bases: os trechos e o carro acompanham
    legs: kept.length === frame.bases.length ? frame.legs : mergeLegs(frame, plan.legs),
    car: { perBase: Object.fromEntries(Object.entries(frame.car.perBase).filter(([id]) => ids.has(id))) },
    notes: frame.notes.filter((n) => !isExampleNote(n)),
  };
  for (const w of warnings) next.notes = addNote(next.notes, w);
  if (asked > MAX_DAYS) next.notes = addNote(next.notes, N.maxDays(asked));

  const prefer = frame.flights.options[frame.flights.chosen]?.label;
  const flights = await buildFlights(
    { iata: frame.iata, start, end: lastDay, people: frame.people, currency: frame.currency, fallbackPerPerson: flightFallback(frame), prefer },
    c.serp,
  );
  next = await researchChosenAreas({ ...next, flights }, c);
  if (flights.note) next.notes = addNote(next.notes, N.quota);
  return next;
}

function removeBase(frame: TripFrame, i: number, c: Ctx): TripFrame {
  if (frame.bases.length === 1) throw new FrameChangeError(adj(frame).onlyBase(frame.bases[i].name));
  // as noites voltam à base anterior (ou à seguinte, se for a primeira)
  const heir = i === 0 ? 1 : i - 1;
  const bases = frame.bases.map((b, k) => (k === heir ? { ...b, nights: b.nights + frame.bases[i].nights } : b)).filter((_, k) => k !== i);
  const removed = frame.bases[i];
  const without: TripFrame = { ...frame, bases };
  const { plan, warnings } = fixFramePlan(planFromFrame(without), fixContext(frame, c.profile, frameDays(frame)));
  const perBase = Object.fromEntries(Object.entries(frame.car.perBase).filter(([id]) => id !== removed.id));
  let notes = frame.notes;
  for (const w of warnings) notes = addNote(notes, w);
  return {
    ...without,
    bases: inOrder(bases, plan.bases.map((p) => p.name)).map((b, k) => ({ ...b, nights: plan.bases[k].nights })),
    legs: mergeLegs(frame, plan.legs),
    car: { perBase },
    notes,
  };
}

/** addBase, cheaper e custom: a planejadora devolve o esqueleto inteiro; as bases existentes preservam estadias e só áreas/bases novas são buscadas. */
async function replan(
  frame: TripFrame,
  request: string,
  c: Ctx,
  mode: { cheaper?: boolean; custom?: boolean; add?: { name: string; nights: number; afterIndex: number } },
): Promise<TripFrame> {
  const { cheaper = false, custom = false, add } = mode;
  const { profile, opts } = c;
  const days = frameDays(frame);
  const people = frame.people.adults + frame.people.children;
  const fixCtx = fixContext(frame, profile, days);
  const L = adj(frame);
  const prompt = `${framePrompt({
    brief: buildBrief(profile, opts.userTexts, fixCtx.locale, frame),
    profile,
    days,
    people,
    youngestChild: fixCtx.youngestChild,
    currency: frame.currency,
    locale: fixCtx.locale,
  })}

${L.replan(frameSummary(frame, profile), request)}`;
  if (!opts.model) throw new FrameChangeError(L.needsModel);
  const { plan, warnings } = await runPlanner({ model: opts.model, prompt, fixCtx, deadline: c.deadline, signal: opts.signal });
  const planBases = plan.bases.map((p) => ({ ...p }));
  const notesOut: string[] = [];

  const match = matchBases(frame.bases, planBases, add?.name);

  if (add) {
    const j = planBases.findIndex((p, k) => match[k] === undefined && same(p.name, add.name));
    if (j < 0) throw new FrameError(L.missingAdded(add.name));
    // as noites pedidas valem para a base nova; as outras se acomodam como no ajuste de noites
    const target = days - 1;
    const wanted = Math.min(add.nights, target - (planBases.length - 1));
    if (planBases[j].nights !== wanted) {
      const all = shiftNights(planBases.map((p) => p.nights), j, wanted, target);
      planBases.forEach((p, k) => (p.nights = all[k]));
    }
    const afterAt = match.indexOf(add.afterIndex);
    if (afterAt < 0 || j !== afterAt + 1) notesOut.push(L.otherPosition(add.name, frame.bases[add.afterIndex].name));
  }

  const said0 = (p: { name: string }) => plan.car.find((x) => same(x.base, p.name));
  const taken = new Set(frame.bases.map((b) => b.id));
  const checkIns = checkInDates(frame.dates.start, planBases.map((b) => b.nights));
  const fresh: { k: number; areaName?: string; target: StayTarget }[] = [];
  // ids das bases novas, definidos já na busca (a necessidade de estacionamento depende do id)
  const freshIds = new Map<number, string>();
  const bases: (Base | null)[] = planBases.map((p, k) => {
    const old = match[k] === undefined ? undefined : frame.bases[match[k]];
    if (!old) {
      const id = freshId(p.name, taken);
      freshIds.set(k, id);
      const use = plan.car.find((x) => same(x.base, p.name))?.use ?? false;
      fresh.push({ k, target: { city: p.name, area: p.areas[0], checkIn: checkIns[k], nights: p.nights, parking: parkingNeed(c.profile, { id, name: p.name }, use) } });
      return null;
    }
    // a base que já existia mantém nome, id, bairros, estadias e escolhas (mesmo que a planejadora a tenha renomeado)
    let base: Base = { ...old, nights: p.nights };
    if (custom) {
      base = {
        ...base,
        ...(p.anchors.length ? { anchors: p.anchors } : {}),
        dayTrips: p.dayTrips,
      };
      const wantedArea = p.areas[0];
      if (wantedArea) {
        const existingIdx = base.areas.findIndex((a) => same(a.name, wantedArea.name));
        if (existingIdx >= 0) {
          if (existingIdx !== base.chosenArea) {
            if (base.areas[existingIdx].stays.length) {
              base = { ...base, chosenArea: existingIdx, chosenStay: 0 };
            } else {
              fresh.push({ k, areaName: wantedArea.name, target: { city: base.name, area: base.areas[existingIdx], checkIn: checkIns[k], nights: p.nights, parking: parkingFor(frame, base, c, custom && said0(p) ? said0(p)!.use : undefined) } });
              base = { ...base, chosenArea: existingIdx, chosenStay: null };
            }
          }
        } else {
          // novo bairro pedido em ajuste livre: entra na frente e recebe busca de hospedagem
          fresh.push({ k, areaName: wantedArea.name, target: { city: base.name, area: wantedArea, checkIn: checkIns[k], nights: p.nights, parking: parkingFor(frame, base, c, custom && said0(p) ? said0(p)!.use : undefined) } });
          base = {
            ...base,
            areas: [{ ...wantedArea, stays: [] }, ...base.areas],
            chosenArea: 0,
            chosenStay: null,
          };
        }
      }
      return base;
    }
    if (!cheaper) return base;
    // bairro mais barato: se a planejadora pôs na frente um bairro que já existe, ele vira o escolhido
    const area = base.areas.findIndex((a) => same(a.name, p.areas[0]?.name ?? ""));
    if (area >= 0 && area !== base.chosenArea && base.areas[area].stays.length) {
      base.chosenArea = area;
      base.chosenStay = 0;
    }
    // estadia mais barata do bairro escolhido
    const cheapest = cheapestStay(base.areas[base.chosenArea]?.stays ?? []);
    if (cheapest !== null) base.chosenStay = cheapest;
    return base;
  });
  const found = await searchStaysFor(
    fresh.map((f) => f.target),
    staySearch(frame, c),
  );
  const perBase: TripFrame["car"]["perBase"] = {};
  const finalBases = bases.map((b, k) => {
    const p = planBases[k];
    const said = plan.car.find((x) => same(x.base, p.name));
    const f = fresh.findIndex((x) => x.k === k);
    if (b) {
      perBase[b.id] =
        custom && said
          ? { use: said.use, why: said.why }
          : (frame.car.perBase[b.id] ?? { use: said?.use ?? false, why: said?.why ?? "" });
      if (f >= 0) {
        const stays = found.stays[f] ?? [];
        const areas = b.areas.map((a, ai) => (ai === b.chosenArea ? { ...a, stays } : a));
        return { ...b, areas, chosenStay: stays.length ? 0 : null };
      }
      return b;
    }
    const id = freshIds.get(k) ?? freshId(p.name, taken);
    perBase[id] = { use: said?.use ?? false, why: said?.why ?? "" };
    return toBase(p, id, [found.stays[f] ?? []]);
  });

  // os trechos conferidos seguem origem → bases → origem: os nomes vêm das bases finais (renomeadas de volta)
  const origin = plan.legs[0]?.from ?? fixCtx.origin ?? "Origem";
  const stops = [origin, ...finalBases.map((b) => b.name), origin];
  const legs = plan.legs.map((l, k) => ({ ...l, from: stops[k] ?? l.from, to: stops[k + 1] ?? l.to }));

  let next: TripFrame = { ...frame, bases: finalBases, legs: mergeLegs(frame, legs), car: { perBase } };
  if (cheaper) {
    const options = frame.flights.options;
    const cheapestFlight = options.reduce((m, o, k) => (orderRange(o.price).low < orderRange(options[m].price).low ? k : m), options[frame.flights.chosen] ? frame.flights.chosen : 0);
    if (options.length) next = { ...next, flights: { ...frame.flights, chosen: cheapestFlight } };
  }
  let notes = searchNotes(frame, frame.notes, found);
  for (const w of [...warnings, ...notesOut]) notes = addNote(notes, w);
  return { ...next, notes };
}

/**
 * Para cada base do plano, o índice da base antiga que ela continua (ou undefined, se é nova). Cada antiga
 * casa uma vez só: primeiro pelo nome, na ordem (cidade repetida casa com a próxima de mesmo nome); depois,
 * para as que sobraram, pelo slug do nome igual ao id antigo ou pela mais próxima até 20 km (renomeada).
 * A base pedida em `addBase` (`added`) nunca casa por renome.
 */
function matchBases(olds: Base[], plan: { name: string; latitude: number; longitude: number }[], added?: string): (number | undefined)[] {
  const used = new Set<number>();
  const match: (number | undefined)[] = plan.map((p) => {
    const k = olds.findIndex((b, i) => !used.has(i) && same(b.name, p.name));
    if (k < 0) return undefined;
    used.add(k);
    return k;
  });
  plan.forEach((p, j) => {
    if (match[j] !== undefined || (added !== undefined && same(p.name, added))) return;
    let k = olds.findIndex((b, i) => !used.has(i) && b.id === slug(p.name));
    if (k < 0) {
      let nearest = RENAME_MAX_M;
      olds.forEach((b, i) => {
        const m = haversineM(b, p);
        if (!used.has(i) && m <= nearest) {
          nearest = m;
          k = i;
        }
      });
    }
    if (k >= 0) {
      used.add(k);
      match[j] = k;
    }
  });
  return match;
}

/** Índice da estadia com a menor diária (null se nenhuma tem preço). */
function cheapestStay(stays: Stay[]): number | null {
  let best: number | null = null;
  let low = Infinity;
  for (const [k, s] of stays.entries()) {
    if (s.nightly && orderRange(s.nightly).low < low) {
      low = orderRange(s.nightly).low;
      best = k;
    }
  }
  return best;
}

async function apply(frame: TripFrame, change: FrameChange, c: Ctx): Promise<TripFrame> {
  const L = adj(frame);
  switch (change.kind) {
    case "chooseStay":
      return chooseStay(frame, baseIndex(frame, change.base), change.area, change.stay);
    case "chooseArea":
      return chooseArea(frame, baseIndex(frame, change.base), change.area, c);
    case "chooseFlight":
      return chooseFlight(frame, change.option);
    case "nights":
      return setNights(frame, baseIndex(frame, change.base), change.nights);
    case "car": {
      const i = baseIndex(frame, change.base);
      if (change.use && c.profile.driving === "no") throw new FrameChangeError(L.noDriving);
      const id = frame.bases[i].id;
      const prev = frame.car.perBase[id];
      const why = prev && prev.use === change.use ? prev.why : change.use ? L.carAsked : L.carDeclined;
      return { ...frame, car: { perBase: { ...frame.car.perBase, [id]: { use: change.use, why } } } };
    }
    case "stayType":
      return researchChosenAreas(frame, c, change.type);
    case "dates":
      return changeDates(frame, change.start, change.end, c);
    case "removeBase":
      return removeBase(frame, baseIndex(frame, change.base), c);
    case "addBase": {
      const afterIndex = baseIndex(frame, change.after);
      const dup = frame.bases.find((b) => same(b.name, change.name) || same(b.id, change.name));
      if (dup) throw new FrameChangeError(L.baseExists(dup.name, frame.bases.map((b) => b.name).join(", ")));
      return replan(
        frame,
        L.addBase(change.name, plural(change.nights, L.night[0], L.night[1]), frame.bases[afterIndex].name),
        c,
        { add: { name: change.name, nights: change.nights, afterIndex } },
      );
    }
    case "cheaper":
      return replan(frame, L.cheaper, c, { cheaper: true });
    case "custom":
      return replan(frame, change.instruction, c, { custom: true });
  }
}

/** Aplica um ajuste ao esqueleto: só faz contas quando dá, busca só o que mudou, e volta à planejadora nas mudanças estruturais. */
export async function adjustFrame(frame: TripFrame, change: FrameChange, opts: AdjustOptions): Promise<TripFrame> {
  const serp: SerpCtx = {
    budget: opts.budget ?? new SearchBudget(ADJUST_SEARCH_LIMIT),
    fetchImpl: opts.fetchImpl,
    cacheDir: opts.cacheDir,
    usageFile: opts.usageFile,
    signal: opts.signal,
    locale: localeOrDefault(frame.lang),
  };
  const c: Ctx = { profile: opts.profile, opts, serp, deadline: Date.now() + (opts.deadlineMs ?? FRAME_DEADLINE_MS) };
  const next = await apply(frame, change, c);
  const out: TripFrame = { ...next, version: frame.version + 1, status: "draft" };
  return { ...out, budget: frameBudget(out, opts.profile) };
}

export function approveFrame(frame: TripFrame): TripFrame {
  return { ...frame, status: "approved" };
}
