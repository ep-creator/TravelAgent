import { z } from "zod";
import { SOURCES } from "../sources/source";
import { USER_AGENT } from "./user-agent";

/**
 * Lugares reais perto de um ponto, via Overpass API (dados do OpenStreetMap, sem chave).
 * Só devolve o que existe no mapa: nome, tipo, coordenadas e o que o OSM souber
 * (cozinha, horário, site). Nada de notas ou preços — o OSM não tem e não inventamos.
 */

/** Ordem medida na rede do usuário: o servidor francês respondeu em ~3 s; o alemão dá 429 e os demais estouram o tempo. */
export const DEFAULT_OVERPASS_URLS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
/** Quanto tempo um servidor que falhou fica de fora das próximas buscas. */
export const COOLDOWN_MS = 300_000;
/** url → quando falhou (epoch ms). Em memória: vale por processo. */
const serverFailedAt = new Map<string, number>();

/** Zera o resfriamento (testes). */
export function resetServerHealth(): void {
  serverFailedAt.clear();
}

/** Saudáveis primeiro e os resfriados no fim, cada grupo na ordem configurada (o prazo do pedido limita até onde se chega). */
function healthyFirst(urls: string[], t: number): string[] {
  const resfriado = (u: string) => {
    const at = serverFailedAt.get(u);
    return at !== undefined && t - at < COOLDOWN_MS;
  };
  return [...urls.filter((u) => !resfriado(u)), ...urls.filter(resfriado)];
}

/** Servidores Overpass, na ordem de tentativa (lista separada por vírgula em OVERPASS_URLS). */
export function overpassEndpoints(env?: string): string[] {
  const list = (env ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  return list.length ? list : [...DEFAULT_OVERPASS_URLS];
}

export const PLACE_KINDS = ["food", "cafe", "sight", "museum", "park", "viewpoint", "market", "nightlife"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** Filtros Overpass por tipo. */
const KIND_FILTERS: Record<PlaceKind, string[]> = {
  food: ['["amenity"="restaurant"]'],
  cafe: ['["amenity"="cafe"]'],
  sight: ['["tourism"="attraction"]', '["historic"~"^(monument|castle|church|fort|building|memorial|ruins)$"]'],
  museum: ['["tourism"="museum"]', '["tourism"="gallery"]'],
  park: ['["leisure"="park"]["name"]', '["leisure"="garden"]'],
  viewpoint: ['["tourism"="viewpoint"]'],
  market: ['["amenity"="marketplace"]'],
  nightlife: ['["amenity"~"^(bar|pub)$"]'],
};

export const PlacesInputSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusM: z.number().int().min(200).max(10000).default(2500).describe("Raio da busca em metros"),
  kinds: z.array(z.enum(PLACE_KINDS)).min(1).describe("Tipos de lugar"),
  limit: z.number().int().min(1).max(60).default(20),
});
export type PlacesInput = z.input<typeof PlacesInputSchema>;

export const PlaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(PLACE_KINDS),
  latitude: z.number(),
  longitude: z.number(),
  cuisine: z.string().optional(),
  openingHours: z.string().optional(),
  closedDays: z.array(z.string()).optional(),
  openState: z.string().optional(),
  description: z.string().optional(),
  website: z.string().optional(),
  wikidata: z.string().optional(),
  distanceM: z.number(),
  /** Bairro em que o lugar foi buscado (viagens antigas não têm). */
  area: z.string().optional(),
  /** id da base do esqueleto em que o lugar foi buscado (desfaz bases de mesmo nome). */
  baseId: z.string().optional(),
  /** Nota e número de avaliações (só quando vêm do Google). */
  rating: z.number().optional(),
  reviews: z.number().optional(),
  priceLevel: z.string().optional(),
  /** URL da foto real (Google Maps / Wikipedia). */
  image: z.url({ protocol: /^https?$/ }).optional().catch(undefined),
  /** De onde vêm os dados do lugar. */
  source: z.enum(SOURCES).optional(),
});
export type Place = z.infer<typeof PlaceSchema>;

export type PlacesResult = { ok: true; places: Place[] } | { ok: false; error: string };

export type LatLng = { latitude: number; longitude: number };

export function haversineM(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

const WALK_M_PER_MIN = 80;

/** Minutos a pé em linha reta, arredondados; no mínimo 1. */
export function walkMinutes(a: LatLng, b: LatLng): number {
  return Math.max(1, Math.round(haversineM(a, b) / WALK_M_PER_MIN));
}

/** Nota × log10(avaliações + 1): boa nota com muita avaliação na frente. Sem nota ou sem avaliações, 0. */
export const qualityScore = (p: { rating?: number; reviews?: number }): number => (p.rating ?? 0) * Math.log10((p.reviews ?? 0) + 1);

/** Consulta por filtros Overpass já prontos (cada um vira `nwr<filtro>["name"](around…)`). */
function overpassQueryFor(input: { latitude: number; longitude: number; radiusM: number; filters: string[]; limit: number }) {
  const around = `(around:${input.radiusM},${input.latitude},${input.longitude})`;
  const parts = input.filters.map((f) => `  nwr${f}["name"]${around};`);
  return `[out:json][timeout:12];\n(\n${parts.join("\n")}\n);\nout center tags ${input.limit};`;
}

export function buildOverpassQuery(input: { latitude: number; longitude: number; radiusM: number; kinds: readonly PlaceKind[] }) {
  return overpassQueryFor({ ...input, filters: input.kinds.flatMap((k) => KIND_FILTERS[k]), limit: 200 });
}

const OverpassElement = z.object({
  type: z.enum(["node", "way", "relation"]),
  id: z.number(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  center: z.object({ lat: z.number(), lon: z.number() }).optional(),
  tags: z.record(z.string(), z.string()).optional(),
});
const OverpassResponse = z.object({ elements: z.array(OverpassElement), remark: z.string().optional() });
type OverpassData = z.infer<typeof OverpassResponse>;
export type OverpassElement = z.infer<typeof OverpassElement>;

/** Sob carga, o Overpass responde 200 com lista vazia e um "remark" de erro: é falha do servidor, não "nada encontrado". */
const SERVER_REMARK = /runtime error|timed out|out of memory|rate_limited/i;

function kindOf(tags: Record<string, string>): PlaceKind | null {
  if (tags.amenity === "restaurant") return "food";
  if (tags.amenity === "cafe") return "cafe";
  if (tags.amenity === "marketplace") return "market";
  if (tags.amenity === "bar" || tags.amenity === "pub") return "nightlife";
  if (tags.tourism === "museum" || tags.tourism === "gallery") return "museum";
  if (tags.tourism === "viewpoint") return "viewpoint";
  if (tags.leisure === "park" || tags.leisure === "garden") return "park";
  if (tags.tourism === "attraction" || tags.historic) return "sight";
  return null;
}

/** Quanto mais o OSM sabe do lugar, mais "notável" ele costuma ser. */
function notability(p: Place) {
  if (p.wikidata) return 3;
  if (p.website) return 2;
  if (p.openingHours) return 1;
  return 0;
}

/** 12 s por tentativa (e [timeout:12] na consulta): dentro do orçamento de 30 s cabe um segundo servidor. */
const ATTEMPT_TIMEOUT_MS = 12000;

export type SearchOptions = {
  /** Prazo final (epoch ms): cada tentativa dura no máximo até ele, e depois dele não se tenta outro servidor. */
  deadline?: number;
  /** Relógio (testes). */
  now?: () => number;
  /** Parar: não tenta outro servidor e aborta a tentativa em curso. */
  signal?: AbortSignal;
};

export type OverpassInput = { latitude: number; longitude: number; radiusM: number; filters: string[]; limit: number };
export type OverpassResult = { ok: true; elements: OverpassElement[] } | { ok: false; error: string };

/** Consulta o Overpass com rotação de servidores, resfriamento e prazo; devolve os elementos crus. */
export async function searchOverpass(
  input: OverpassInput,
  fetchImpl: typeof fetch = fetch,
  opts: SearchOptions = {},
): Promise<OverpassResult> {
  const body = "data=" + encodeURIComponent(overpassQueryFor(input));
  const now = opts.now ?? Date.now;
  let data: OverpassData | null = null;
  // motivos distintos, na ordem em que aconteceram (vão juntos na mensagem de erro)
  const motivos: string[] = [];
  let agora = now(); // atualizado a cada tentativa; é o carimbo do resfriamento
  const falhou = (url: string, motivo: string, resfriar = true) => {
    if (resfriar) serverFailedAt.set(url, agora);
    if (!motivos.includes(motivo)) motivos.push(motivo);
    console.warn("[places]", url, motivo);
  };
  let primeira = true;
  for (const url of healthyFirst(overpassEndpoints(process.env.OVERPASS_URLS), agora)) {
    if (!primeira) agora = now();
    primeira = false;
    if (opts.signal?.aborted) break;
    const left = opts.deadline === undefined ? ATTEMPT_TIMEOUT_MS : opts.deadline - agora;
    if (left <= 0) {
      if (!motivos.includes("tempo esgotado")) motivos.push("tempo esgotado");
      break;
    }
    try {
      const r = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
        body,
        signal: opts.signal
          ? AbortSignal.any([AbortSignal.timeout(Math.min(ATTEMPT_TIMEOUT_MS, left)), opts.signal])
          : AbortSignal.timeout(Math.min(ATTEMPT_TIMEOUT_MS, left)),
      });
      if (!r.ok) {
        // só 400 é erro de sintaxe da nossa consulta; 403/429/5xx são bloqueio ou carga do espelho e giram para o próximo
        const nossa = r.status === 400;
        falhou(url, String(r.status), !nossa);
        if (nossa) break;
        continue;
      }
      const parsed = OverpassResponse.safeParse(await r.json().catch(() => null));
      if (!parsed.success) {
        falhou(url, "resposta inválida");
        continue;
      }
      if (!parsed.data.elements.length && parsed.data.remark && SERVER_REMARK.test(parsed.data.remark)) {
        falhou(url, "servidor excedeu o tempo da consulta");
        continue;
      }
      serverFailedAt.delete(url); // respondeu direito: volta a ser saudável
      data = parsed.data;
      break;
    } catch (e) {
      // Parar não é culpa do servidor
      if (opts.signal?.aborted) break;
      const name = e instanceof Error || e instanceof DOMException ? e.name : "";
      const timedOut = name === "TimeoutError" || name === "AbortError";
      // corte pelo prazo do pedido (left < limite da tentativa) não é culpa do servidor: não resfria
      falhou(url, timedOut ? "tempo esgotado" : "falha de rede", !timedOut || left >= ATTEMPT_TIMEOUT_MS);
    }
  }
  if (!data && opts.signal?.aborted) return { ok: false, error: "Busca interrompida." };
  if (!data) return { ok: false, error: `OpenStreetMap indisponível (${motivos.join("; ")}).` };
  return { ok: true, elements: data.elements };
}

export async function searchPlaces(
  input: PlacesInput,
  fetchImpl: typeof fetch = fetch,
  opts: SearchOptions = {},
): Promise<PlacesResult> {
  const q = PlacesInputSchema.parse(input);
  const r = await searchOverpass(
    { latitude: q.latitude, longitude: q.longitude, radiusM: q.radiusM, filters: q.kinds.flatMap((k) => KIND_FILTERS[k]), limit: 200 },
    fetchImpl,
    opts,
  );
  if (!r.ok) return r;

  const seen = new Set<string>();
  const places: Place[] = [];
  for (const el of r.elements) {
    const tags = el.tags ?? {};
    const name = tags["name:pt"] ?? tags.name;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    const kind = kindOf(tags);
    if (!name || lat === undefined || lon === undefined || !kind || !q.kinds.includes(kind)) continue;
    const key = `${kind}:${name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({
      id: `osm:${el.type}/${el.id}`,
      name,
      kind,
      latitude: lat,
      longitude: lon,
      ...(tags.cuisine && { cuisine: tags.cuisine.replace(/;/g, ", ") }),
      ...(tags.opening_hours && { openingHours: tags.opening_hours }),
      ...((tags.website ?? tags["contact:website"]) && { website: tags.website ?? tags["contact:website"] }),
      ...(tags.wikidata && { wikidata: tags.wikidata }),
      distanceM: haversineM(q, { latitude: lat, longitude: lon }),
    });
  }

  places.sort((a, b) => notability(b) - notability(a) || a.distanceM - b.distanceM);
  return { ok: true, places: places.slice(0, q.limit) };
}
