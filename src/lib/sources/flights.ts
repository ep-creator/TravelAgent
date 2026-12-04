import type { Range } from "../trip/schema";
import { serpSearch, type SearchBudget, type Source } from "./serpapi";
import type { Locale } from "@/lib/i18n/locale";

export type FlightOption = {
  label: "cheapest" | "best";
  price: Range;
  airlines: string[];
  stops: number;
  durationMin: number;
  source: Source;
  link?: string;
};

export type FlightsResult = {
  options: FlightOption[];
  typicalRange?: Range;
  level?: "low" | "typical" | "high";
  searchUrl: string;
  source: Source;
  fetchedAt?: string;
  note?: string;
};

export type FlightQuery = { from: string; to: string; outbound: string; inbound: string; adults: number; children: number; currency: string };
type Ctx = {
  budget: SearchBudget;
  fetchImpl?: typeof fetch;
  fallback: { perPerson: Range };
  /** Só para testes: onde fica o cache e o contador local. */
  cacheDir?: string;
  usageFile?: string;
  /** Parar: a busca é abortada. */
  signal?: AbortSignal;
  /** Idioma dos resultados e das notas. */
  locale?: Locale;
};

export const IATA_LIST = /^[A-Z]{3}(,[A-Z]{3})*$/;

/** Link público do Google Flights (nunca o da SerpApi, que leva a chave). */
function publicUrl(q: FlightQuery): string {
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${q.from} to ${q.to} on ${q.outbound} through ${q.inbound}`)}`;
}

function fallbackResult(q: FlightQuery, ctx: Ctx, note?: string): FlightsResult {
  const n = Math.max(1, q.adults + q.children);
  const { low, high } = ctx.fallback.perPerson;
  return {
    options: [
      { label: "best", price: { low: low * n, high: high * n }, airlines: [], stops: 0, durationMin: 0, source: "estimate" },
    ],
    searchUrl: publicUrl(q),
    source: "estimate",
    ...(note ? { note } : {}),
  };
}

type Raw = { flights?: { airline?: unknown }[]; layovers?: unknown[]; total_duration?: unknown; price?: unknown };

function toOption(label: FlightOption["label"], r: Raw): FlightOption | null {
  if (typeof r.price !== "number" || !Number.isFinite(r.price)) return null;
  const airlines = [...new Set((r.flights ?? []).map((f) => f.airline).filter((a): a is string => typeof a === "string"))];
  return {
    label,
    price: { low: r.price, high: r.price },
    airlines,
    stops: Array.isArray(r.layovers) ? r.layovers.length : Math.max(0, (r.flights?.length ?? 1) - 1),
    durationMin: typeof r.total_duration === "number" ? r.total_duration : 0,
    source: "google",
  };
}

const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);

const LARGE_GROUP_MIN = 4;

const scaleRange = (r: Range, k: number): Range => ({ low: r.low * k, high: r.high * k });

export async function findFlights(q: FlightQuery, ctx: Ctx): Promise<FlightsResult> {
  const en = ctx.locale === "en";
  if (!IATA_LIST.test(q.from) || !IATA_LIST.test(q.to)) return fallbackResult(q, ctx);

  const totalPeople = Math.max(1, q.adults + q.children);
  const splitGroup = totalPeople >= LARGE_GROUP_MIN;

  const res = await serpSearch(
    {
      engine: "google_flights",
      departure_id: q.from,
      arrival_id: q.to,
      outbound_date: q.outbound,
      return_date: q.inbound,
      type: 1,
      adults: splitGroup ? 1 : q.adults,
      children: splitGroup ? 0 : q.children,
      currency: q.currency,
      hl: "pt-BR",
      gl: "br",
    },
    { budget: ctx.budget, fetchImpl: ctx.fetchImpl, cacheDir: ctx.cacheDir, usageFile: ctx.usageFile, signal: ctx.signal, locale: ctx.locale },
  );
  if (!res.ok) return fallbackResult(q, ctx, res.reason === "quota" ? (en ? "Estimated flights: the search quota ran out." : "Voos estimados: a cota de buscas esgotou.") : undefined);

  const data = res.data as { best_flights?: unknown; other_flights?: unknown; price_insights?: Record<string, unknown> };
  const best = list(data.best_flights);
  const all = [...best, ...list(data.other_flights)].filter((r) => typeof r.price === "number");
  if (all.length === 0) return fallbackResult(q, ctx);

  const bestRaw = best.find((r) => typeof r.price === "number") ?? all[0];
  const cheapestRaw = all.reduce((m, r) => ((r.price as number) < (m.price as number) ? r : m));
  const scale = splitGroup ? totalPeople : 1;
  const scaleOpt = (opt: FlightOption): FlightOption => (scale > 1 ? { ...opt, price: scaleRange(opt.price, scale) } : opt);
  const options = [scaleOpt(toOption("best", bestRaw)!)];
  if (cheapestRaw !== bestRaw) options.unshift(scaleOpt(toOption("cheapest", cheapestRaw)!));

  const ins = data.price_insights;
  const range = Array.isArray(ins?.typical_price_range) ? ins.typical_price_range : null;
  const level = ins?.price_level;
  return {
    options,
    ...(range && typeof range[0] === "number" && typeof range[1] === "number"
      ? { typicalRange: scaleRange({ low: range[0], high: range[1] }, scale) }
      : {}),
    ...(level === "low" || level === "typical" || level === "high" ? { level } : {}),
    searchUrl: publicUrl(q),
    source: "google",
    fetchedAt: res.fetchedAt,
    ...(splitGroup
      ? {
          note: en
            ? `Fare calculated per person × ${totalPeople} (in groups of ${LARGE_GROUP_MIN}+, buying separately or in pairs avoids inflated block fares).`
            : `Tarifa calculada por pessoa × ${totalPeople} (em grupos de ${LARGE_GROUP_MIN}+, comprar separado ou em duplas evita tarifas infladas de bloco).`,
        }
      : {}),
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Datas de exemplo: ida no dia 10 do mês, no primeiro futuro; volta `days` dias contando a ida. */
export function exampleDates(month: number, days: number, today: Date): { start: string; end: string } {
  const todayDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let year = today.getUTCFullYear();
  if (Date.UTC(year, month - 1, 10) < todayDay) year += 1;
  const start = new Date(Date.UTC(year, month - 1, 10));
  const end = new Date(start.getTime() + (Math.max(1, days) - 1) * 86_400_000);
  return { start: iso(start), end: iso(end) };
}
