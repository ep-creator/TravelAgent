import { z } from "zod";

/**
 * Clima típico de um mês num lugar, a partir de dados observados (Open-Meteo Archive / ERA5).
 * Usa os 3 últimos anos completos daquele mês — é "como costuma ser", não previsão.
 */

const ENDPOINT = "https://archive-api.open-meteo.com/v1/archive";
const YEARS = 3;
const RAINY_DAY_MM = 1;

export const ClimateInputSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  month: z.number().int().min(1).max(12).describe("Mês da viagem, 1 = janeiro"),
});
export type ClimateInput = z.infer<typeof ClimateInputSchema>;

const ArchiveResponse = z.object({
  daily: z.object({
    time: z.array(z.string()),
    temperature_2m_max: z.array(z.number().nullable()),
    temperature_2m_min: z.array(z.number().nullable()),
    precipitation_sum: z.array(z.number().nullable()),
  }),
});

export type Climate = {
  ok: true;
  month: number;
  avgHighC: number;
  avgLowC: number;
  /** fração de dias com chuva ≥ 1 mm (0–1) */
  rainyDayShare: number;
  avgMonthlyRainMm: number;
  years: number[];
  source: string;
};
export type ClimateResult = Climate | { ok: false; error: string };

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** Último ano em que o mês já terminou (dados de arquivo têm alguns dias de atraso). */
function lastCompleteYear(month: number, now: Date) {
  const endOfMonthThisYear = Date.UTC(now.getUTCFullYear(), month, 0) + 7 * 86400e3;
  return endOfMonthThisYear < now.getTime() ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

const STOPPED: ClimateResult = { ok: false, error: "Busca interrompida." };

/** `signal` (o Parar) interrompe a consulta e devolve "Busca interrompida.", não uma falha do serviço. */
export async function getClimate(
  input: ClimateInput,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
  signal?: AbortSignal,
): Promise<ClimateResult> {
  const { latitude, longitude, month } = ClimateInputSchema.parse(input);
  const endYear = lastCompleteYear(month, now);
  const startYear = endYear - (YEARS - 1);

  const url = new URL(ENDPOINT);
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("start_date", `${startYear}-${pad(month)}-01`);
  url.searchParams.set("end_date", `${endYear}-${pad(month)}-${pad(lastDay(endYear, month))}`);
  url.searchParams.set("daily", "temperature_2m_max,temperature_2m_min,precipitation_sum");
  url.searchParams.set("timezone", "auto");

  if (signal?.aborted) return STOPPED;
  const timeout = AbortSignal.timeout(12000);
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
  } catch {
    if (signal?.aborted) return STOPPED;
    return { ok: false, error: "Não consegui consultar o serviço de clima agora." };
  }
  if (!res.ok) return { ok: false, error: `Serviço de clima respondeu ${res.status}.` };

  const body: unknown = await res.json().catch(() => null);
  if (signal?.aborted) return STOPPED;
  const parsed = ArchiveResponse.safeParse(body);
  if (!parsed.success) return { ok: false, error: "Resposta inesperada do serviço de clima." };

  const d = parsed.data.daily;
  const highs: number[] = [];
  const lows: number[] = [];
  const rains: number[] = [];
  d.time.forEach((t, i) => {
    if (Number(t.slice(5, 7)) !== month) return;
    const hi = d.temperature_2m_max[i];
    const lo = d.temperature_2m_min[i];
    const rain = d.precipitation_sum[i];
    if (hi != null) highs.push(hi);
    if (lo != null) lows.push(lo);
    if (rain != null) rains.push(rain);
  });
  if (!highs.length || !lows.length) return { ok: false, error: "Sem dados de clima para esse lugar e mês." };

  const years: number[] = [];
  for (let y = startYear; y <= endYear; y++) years.push(y);

  return {
    ok: true,
    month,
    avgHighC: round1(avg(highs)),
    avgLowC: round1(avg(lows)),
    rainyDayShare: Math.round((rains.filter((r) => r >= RAINY_DAY_MM).length / Math.max(rains.length, 1)) * 100) / 100,
    avgMonthlyRainMm: Math.round(rains.reduce((a, b) => a + b, 0) / years.length),
    years,
    source: "Open-Meteo (dados históricos ERA5)",
  };
}
