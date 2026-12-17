import { z } from "zod";
import type { Locale } from "@/lib/i18n/locale";
import { stripAccents } from "@/lib/text";
import { USER_AGENT } from "./user-agent";

/**
 * Geocodificação via Open-Meteo (dados GeoNames). Sem chave de API.
 * Docs: https://open-meteo.com/en/docs/geocoding-api
 */

const ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";

const OpenMeteoResult = z.object({
  id: z.number(),
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  country: z.string().optional(),
  country_code: z.string().optional(),
  admin1: z.string().optional(),
  timezone: z.string().optional(),
  population: z.number().optional(),
  feature_code: z.string().optional(),
});

const OpenMeteoResponse = z.object({
  results: z.array(OpenMeteoResult).optional(),
});

export const GeocodeInputSchema = z.object({
  query: z.string().min(1).max(120).describe("Nome do lugar, ex.: 'Recife' ou 'Kyoto'"),
  countryCode: z
    .string()
    .length(2)
    .optional()
    .describe("Código ISO de 2 letras para desambiguar, ex.: 'BR'"),
});

export type GeocodeInput = z.infer<typeof GeocodeInputSchema>;

export type DestinationKind = "city" | "region" | "country";

const COUNTRY_CODES = new Set(["PCL", "PCLI", "PCLD", "PCLF", "PCLS", "PCLIX"]);
const REGION_CODES = new Set(["ADM1", "ADM2", "ADMD", "RGN", "ISL", "ISLS", "MTS", "MT", "AREA", "VAL", "PEN", "CST", "PRK", "LKS", "CONT", "ZN"]);
const NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/search";
const SMALL_PLACE_MAX_POP = 50_000;

const NominatimResult = z.object({
  place_id: z.number(),
  name: z.string().min(1),
  lat: z.string(),
  lon: z.string(),
  type: z.string().optional(),
  addresstype: z.string().optional(),
  address: z
    .object({
      country: z.string().optional(),
      country_code: z.string().optional(),
      state: z.string().optional(),
    })
    .optional(),
});
const NominatimResponse = z.array(NominatimResult);

function kindFromNominatim(addresstype?: string, type?: string): DestinationKind {
  if (addresstype === "country" || type === "country") return "country";
  const regionRe = /^(state|state_district|region|province|county|island|archipelago|mountain_range|natural|valley|peninsula|national_park|protected_area)$/i;
  if ((addresstype && regionRe.test(addresstype)) || (type && regionRe.test(type))) return "region";
  return "city";
}

/** O limite de tempo do pedido, somado ao Parar da pessoa quando há um. */
const limitedBy = (ms: number, signal?: AbortSignal) =>
  signal ? AbortSignal.any([AbortSignal.timeout(ms), signal]) : AbortSignal.timeout(ms);

async function searchNominatim(
  query: string,
  countryCode: string | undefined,
  fetchImpl: typeof fetch,
  locale: Locale = "pt",
  signal?: AbortSignal,
): Promise<Place[]> {
  const url = new URL(NOMINATIM_ENDPOINT);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "3");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", locale);
  if (countryCode) url.searchParams.set("countrycodes", countryCode.toLowerCase());
  try {
    const res = await fetchImpl(url, {
      headers: { "user-agent": USER_AGENT },
      signal: limitedBy(5000, signal),
    });
    if (!res.ok) return [];
    const parsed = NominatimResponse.safeParse(await res.json().catch(() => null));
    if (!parsed.success) return [];
    return parsed.data
      .map((r): Place | null => {
        const latitude = Number(r.lat);
        const longitude = Number(r.lon);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        return {
          id: r.place_id,
          name: r.name,
          ...(r.address?.state && r.address.state !== r.name ? { admin1: r.address.state } : {}),
          ...(r.address?.country ? { country: r.address.country } : {}),
          ...(r.address?.country_code ? { countryCode: r.address.country_code.toUpperCase() } : {}),
          latitude,
          longitude,
          kind: kindFromNominatim(r.addresstype, r.type),
        };
      })
      .filter((p): p is Place => !!p);
  } catch {
    return [];
  }
}

const normKey = (p: Place) =>
  stripAccents(`${p.name}|${p.countryCode ?? p.country ?? ""}`).toLowerCase();

/** País, região ou cidade, pelo código GeoNames (feature_code). */
export function kindFromFeatureCode(code?: string): DestinationKind {
  if (code && COUNTRY_CODES.has(code)) return "country";
  if (code && REGION_CODES.has(code)) return "region";
  return "city";
}

export type Place = {
  id: number;
  name: string;
  admin1?: string;
  country?: string;
  countryCode?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
  population?: number;
  kind: DestinationKind;
};

export type GeocodeResult =
  | { ok: true; candidates: Place[] }
  | { ok: false; error: string };

const STOPPED: GeocodeResult = { ok: false, error: "Busca interrompida." };

/** `signal` (o Parar) interrompe as duas consultas e devolve "Busca interrompida.", não uma falha do serviço. */
export async function geocode(
  input: GeocodeInput,
  fetchImpl: typeof fetch = fetch,
  locale: Locale = "pt",
  signal?: AbortSignal,
): Promise<GeocodeResult> {
  const { query, countryCode } = GeocodeInputSchema.parse(input);
  const url = new URL(ENDPOINT);
  url.searchParams.set("name", query);
  url.searchParams.set("count", "5");
  url.searchParams.set("language", locale);
  url.searchParams.set("format", "json");
  if (countryCode) url.searchParams.set("countryCode", countryCode.toUpperCase());

  if (signal?.aborted) return STOPPED;
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: limitedBy(8000, signal) });
  } catch {
    if (signal?.aborted) return STOPPED;
    return { ok: false, error: "Não consegui consultar o serviço de mapas agora." };
  }
  if (!res.ok) return { ok: false, error: `Serviço de mapas respondeu ${res.status}.` };

  let body: unknown;
  try {
    body = await res.json();
  } catch (e) {
    if (signal?.aborted) return STOPPED;
    throw e;
  }
  const parsed = OpenMeteoResponse.safeParse(body);
  if (!parsed.success) return { ok: false, error: "Resposta inesperada do serviço de mapas." };

  const candidates = (parsed.data.results ?? [])
    // cidades e lugares povoados primeiro; maiores primeiro
    .sort((a, b) => (b.population ?? 0) - (a.population ?? 0))
    .slice(0, 3)
    .map<Place>((r) => ({
      id: r.id,
      name: r.name,
      admin1: r.admin1,
      country: r.country,
      countryCode: r.country_code,
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: r.timezone,
      population: r.population,
      kind: kindFromFeatureCode(r.feature_code),
    }));

  // Open-Meteo costuma omitir estados/regiões (ex.: "Califórnia" devolve só vilas pequenas): completa via Nominatim
  const needsRegionCheck =
    candidates.length === 0 ||
    (!candidates.some((c) => c.kind === "country" || c.kind === "region") &&
      candidates.every((c) => (c.population ?? 0) < SMALL_PLACE_MAX_POP));

  if (needsRegionCheck) {
    if (signal?.aborted) return STOPPED;
    const nom = await searchNominatim(query, countryCode, fetchImpl, locale, signal);
    if (signal?.aborted) return STOPPED;
    if (nom.length > 0) {
      if (candidates.length === 0) return { ok: true, candidates: nom.slice(0, 3) };
      const regions = nom.filter((c) => c.kind === "country" || c.kind === "region");
      if (regions.length > 0) {
        const merged: Place[] = [];
        const seen = new Set<string>();
        for (const p of [...regions, ...candidates]) {
          const k = normKey(p);
          if (seen.has(k)) continue;
          seen.add(k);
          merged.push(p);
          if (merged.length >= 3) break;
        }
        return { ok: true, candidates: merged };
      }
    }
  }

  return { ok: true, candidates };
}
