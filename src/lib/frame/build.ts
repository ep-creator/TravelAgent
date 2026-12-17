import { generateText, JSONParseError, NoObjectGeneratedError, Output, TypeValidationError, type LanguageModel } from "ai";
import { ZodError } from "zod";
import type { TravelerProfile } from "@/lib/profile";
import { findFlights, type FlightsResult } from "@/lib/sources/flights";
import { searchTurns, type SearchBudget } from "@/lib/sources/serpapi";
import { findStays, type Stay } from "@/lib/sources/stays";
import { stripAccents } from "@/lib/text";
import { orderRange, peopleOf } from "@/lib/trip/budget";
import type { Range } from "@/lib/trip/schema";
import { FrameError, FramePlanSchema, fixFramePlan, type FixContext, type FixedPlan, type FramePlan } from "./rules";
import type { Base, Leg, TripFrame } from "./schema";
import { SINGLE_BASE_TEXT } from "./single-base.text";
import type { Locale } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";

/** Etapas comuns a `proposeFrame` e `adjustFrame`: planejadora, voo, hospedagem e montagem das bases. */

/** Idade assumida para criança sem idade informada. */
const DEFAULT_CHILD_AGE = 8;
const DAY_MS = 86_400_000;

export const QUOTA_NOTE = "A cota de buscas do Google acabou; o que faltou usa estimativas.";
export const LIMIT_NOTE = "Parte da hospedagem usa estimativas (limite de buscas por esqueleto).";

/** As notas que o código escreve no esqueleto, por idioma (o português é o de sempre). */
export const FRAME_NOTES = {
  pt: {
    quota: QUOTA_NOTE,
    limit: LIMIT_NOTE,
    exampleDates: (range: string) => `Datas de exemplo (${range}): os preços mudam quando você fixar as datas.`,
    skipped: (list: string) => `Faltou tempo para buscar hospedagem em: ${list}.`,
    maxDays: (asked: number) => `A viagem tem ${asked} dias; planejo até 14 dias.`,
  },
  en: {
    quota: "The Google search quota ran out; what was missing uses estimates.",
    limit: "Some lodging uses estimates (search limit per trip outline).",
    exampleDates: (range: string) => `Example dates (${range}): prices change once you set the dates.`,
    skipped: (list: string) => `Ran out of time to search for lodging in: ${list}.`,
    maxDays: (asked: number) => `The trip is ${asked} days; I plan up to 14 days.`,
  },
} satisfies Record<Locale, unknown>;

/** A nota das datas de exemplo, em qualquer idioma (para trocá-la quando as datas são fixadas). */
export const isExampleNote = (n: string) => n.startsWith("Datas de exemplo") || n.startsWith("Example dates");

/** O que a planejadora ouve quando a resposta é recusada, por idioma. */
const PLANNER_TEXT = {
  pt: {
    retry: (prompt: string, err: string) => `${prompt}\n\nSua resposta anterior foi recusada: ${err} Corrija e responda de novo.`,
    badFormat: "a resposta não seguiu o formato pedido.",
    invalid: (err: string) => `A planejadora não propôs um esqueleto válido: ${err}`,
  },
  en: {
    retry: (prompt: string, err: string) => `${prompt}\n\nYour previous answer was rejected: ${err} Fix it and answer again.`,
    badFormat: "the answer didn't follow the requested format.",
    invalid: (err: string) => `The planner didn't propose a valid trip outline: ${err}`,
  },
} satisfies Record<Locale, unknown>;
/** Tempo das buscas depois da planejadora: o modelo não pode passar de `prazo − 15 s`. */
export const SEARCH_RESERVE_MS = 15_000;
/** Mínimo de tempo dado à planejadora, mesmo com o prazo apertado. */
export const PLANNER_MIN_MS = 5_000;

const isAbort = (e: unknown) => e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError");

/** Sinal que aborta em `ms` (setTimeout, para os testes com tempo falso). */
function timeoutSignal(ms: number, message: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException(message, "TimeoutError")), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** Resposta do modelo fora do formato: vale outra tentativa. Erro de API/cota/chave, não. */
function isBadOutput(e: unknown) {
  return NoObjectGeneratedError.isInstance(e) || TypeValidationError.isInstance(e) || JSONParseError.isInstance(e) || e instanceof ZodError;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Extrai YYYY-MM-DD válido (aceita sufixo T...); devolve null se formato ou data do calendário forem inválidos. */
export function parseIsoDate(raw?: string): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/);
  if (!m) return null;
  const d = m[1];
  const ms = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(ms) && iso(ms) === d ? d : null;
}
export const addDays = (date: string, n: number) => iso(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS);
export const brDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
/** "10/11" em português, "11/10" em inglês: só no resumo que vai para a IA. Na tela, `formatDateRange`. */
export const dateLabel = (date: string, locale: Locale = "pt") => (locale === "en" ? `${date.slice(5, 7)}/${date.slice(8, 10)}` : brDate(date));
/** Dias de `start` a `end`, contando os dois. */
export const daysBetween = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;

/** Data de entrada em cada base, a partir do início e das noites. */
export function checkInDates(start: string, nights: number[]): string[] {
  let offset = 0;
  return nights.map((n) => {
    const d = addDays(start, offset);
    offset += n;
    return d;
  });
}

export type FramePeople = TripFrame["people"];

export function framePeople(profile: TravelerProfile): FramePeople {
  const party = profile.party;
  const total = peopleOf(profile).people;
  const children = party?.children ?? party?.childrenAges?.length ?? 0;
  const adults = Math.max(1, total - children);
  const childrenAges = Array.from({ length: children }, (_, i) => party?.childrenAges?.[i] ?? DEFAULT_CHILD_AGE);
  return { adults, children, childrenAges };
}

/** Slug do nome: minúsculas, sem acento, hífens. */
export function slug(name: string): string {
  return (
    stripAccents(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "base"
  );
}

/** Id novo para `name` que não colide com `taken` ("-2", "-3"…); o id entra em `taken`. */
export function freshId(name: string, taken: Set<string>): string {
  const s = slug(name);
  let id = s;
  for (let n = 2; taken.has(id); n++) id = `${s}-${n}`;
  taken.add(id);
  return id;
}

/** Ids das bases: slug do nome; repetido ganha "-2", "-3"… */
export function baseIds(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => freshId(name, taken));
}

/** Planejadora com prazo; a conferência recusa → 1 nova tentativa com o erro no prompt. */
export async function runPlanner(o: {
  model: LanguageModel;
  prompt: string;
  fixCtx: FixContext;
  deadline: number;
  /** Parar: a planejadora é abortada (o erro sobe como está, sem nova tentativa). */
  signal?: AbortSignal;
}): Promise<{ plan: FixedPlan; warnings: string[] }> {
  const plannerLeft = () => o.deadline - SEARCH_RESERVE_MS - Date.now();
  let fixed: { plan: FixedPlan; warnings: string[] } | null = null;
  const locale = o.fixCtx.locale ?? "pt";
  const T = PLANNER_TEXT[locale];
  const { plannerTimeout } = SINGLE_BASE_TEXT[locale];
  let lastError = "";
  for (let attempt = 0; attempt < 2 && !fixed; attempt++) {
    // a nova tentativa só acontece se ainda sobrar tempo
    if (attempt > 0 && plannerLeft() <= 0) break;
    const timeout = timeoutSignal(Math.max(PLANNER_MIN_MS, plannerLeft()), plannerTimeout);
    try {
      const { output } = await generateText({
        model: o.model,
        output: Output.object({ schema: describedIn(FramePlanSchema, locale) }),
        prompt: attempt === 0 ? o.prompt : T.retry(o.prompt, lastError),
        maxRetries: 1,
        providerOptions: { google: { thinkingConfig: { thinkingLevel: attempt === 0 ? "medium" : "low" } } },
        abortSignal: o.signal ? AbortSignal.any([timeout.signal, o.signal]) : timeout.signal,
      });
      fixed = fixFramePlan(output as FramePlan, o.fixCtx);
    } catch (e) {
      if (o.signal?.aborted) throw e;
      if (timeout.signal.aborted || isAbort(e)) throw new FrameError(plannerTimeout);
      if (!(e instanceof FrameError) && !isBadOutput(e)) throw e;
      // o erro cru do AI SDK (em inglês) fica só no terminal
      if (!(e instanceof FrameError)) console.warn("[frame] planejadora:", e instanceof Error ? e.message : e);
      lastError = e instanceof FrameError ? e.message : T.badFormat;
    } finally {
      timeout.clear();
    }
  }
  if (!fixed) throw new FrameError(T.invalid(lastError));
  return fixed;
}

export type SerpCtx = { budget: SearchBudget; fetchImpl?: typeof fetch; cacheDir?: string; usageFile?: string; signal?: AbortSignal; locale?: Locale };

/** Voo de ida e volta; a opção escolhida é a de `prefer` (padrão "best"), se existir. */
export async function buildFlights(
  q: { iata: TripFrame["iata"]; start: string; end: string; people: FramePeople; currency: string; fallbackPerPerson: Range; prefer?: "cheapest" | "best" },
  serp: SerpCtx,
): Promise<TripFrame["flights"]> {
  const flights: FlightsResult = await findFlights(
    { from: q.iata.from, to: q.iata.to, outbound: q.start, inbound: q.end, adults: q.people.adults, children: q.people.children, currency: q.currency },
    { ...serp, fallback: { perPerson: q.fallbackPerPerson } },
  );
  const prefer = q.prefer ?? "best";
  return { ...flights, chosen: Math.max(0, flights.options.findIndex((o) => o.label === prefer)) };
}

export type StayTarget = {
  city: string;
  area: { name: string; latitude: number; longitude: number };
  checkIn: string;
  nights: number;
  /** Estacionamento que a base exige (ver `parkingNeed`); a busca filtra ou ordena por ele. */
  parking?: "onsite" | "nearby";
};

export type StaySearch = {
  people: FramePeople;
  type: NonNullable<TravelerProfile["lodging"]>["type"];
  breakfast?: NonNullable<TravelerProfile["lodging"]>["breakfast"];
  currency: string;
  targetNightly: Range;
  /** Passado o prazo, os bairros seguintes (a partir do 2º) ficam sem busca. */
  deadline?: number;
  serp: SerpCtx;
};

/** Hospedagem de cada bairro em lotes paralelos de 3; se as buscas não dão para todos, os primeiros da lista têm prioridade. `stays[i]` é null quando o prazo pulou o bairro. */
export async function searchStaysFor(
  targets: StayTarget[],
  s: StaySearch,
): Promise<{ stays: (Stay[] | null)[]; quotaHit: boolean; limitHit: boolean; skipped: string[] }> {
  const stays: (Stay[] | null)[] = new Array<Stay[] | null>(targets.length).fill(null);
  let quotaHit = false;
  let limitHit = false;
  const skipped: string[] = [];
  const CONCURRENCY = 3;
  for (let start = 0; start < targets.length; start += CONCURRENCY) {
    const indices: number[] = [];
    for (let i = start; i < Math.min(start + CONCURRENCY, targets.length); i++) {
      const t = targets[i];
      // Parar: os bairros seguintes ficam sem busca (o resultado não chega a ninguém)
      if (s.serp.signal?.aborted) continue;
      if (i > 0 && s.deadline !== undefined && Date.now() >= s.deadline) {
        skipped.push(`${t.area.name} (${t.city})`);
        continue;
      }
      indices.push(i);
    }
    if (!indices.length) continue;
    const turns = searchTurns(indices.length);
    const results = await Promise.all(
      indices.map((i, at) => {
        const t = targets[i];
        return findStays(
          {
            area: t.area.name,
            city: t.city,
            latitude: t.area.latitude,
            longitude: t.area.longitude,
            checkIn: t.checkIn,
            checkOut: addDays(t.checkIn, t.nights),
            adults: s.people.adults,
            children: s.people.children,
            childrenAges: s.people.childrenAges,
            type: s.type,
            breakfast: s.breakfast,
            currency: s.currency,
            targetNightly: s.targetNightly,
            parking: t.parking,
          },
          { ...s.serp, turn: turns[at], ...(s.deadline !== undefined && { overpassOpts: { deadline: s.deadline } }) },
        ).finally(turns[at].done);
      }),
    );
    for (const [ri, r] of results.entries()) {
      stays[indices[ri]] = r.stays;
      if (r.reason === "quota") quotaHit = true;
      if (r.reason === "budget") limitHit = true;
    }
  }
  return { stays, quotaHit, limitHit, skipped };
}

/** Base do frame a partir da base conferida e das estadias de cada bairro; escolhe o bairro 0 e a 1ª estadia. */
export function toBase(b: FixedPlan["bases"][number], id: string, stays: Stay[][]): Base {
  return {
    id,
    name: b.name,
    latitude: b.latitude,
    longitude: b.longitude,
    nights: b.nights,
    why: b.why,
    anchors: b.anchors,
    dayTrips: b.dayTrips,
    areas: b.areas.map((a, ai) => ({ ...a, stays: stays[ai] ?? [] })),
    chosenArea: 0,
    chosenStay: stays[0]?.length ? 0 : null,
  };
}

/** Trecho do frame a partir do trecho conferido (estimativa; duração só quando vier de fora). */
export function toLeg(l: FixedPlan["legs"][number], durationMin?: number): Leg {
  const leg: Leg = { from: l.from, to: l.to, mode: l.mode, source: "estimate", ...(l.why && { why: l.why }) };
  if (l.costPerPerson) leg.costPerPerson = orderRange(l.costPerPerson);
  if (durationMin !== undefined) leg.durationMin = durationMin;
  return leg;
}
