import type { Place } from "../tools/places";

const USER_AGENT = "TravelAgent/0.2 (projeto pessoal; +https://github.com)";
const WIKI_TIMEOUT_MS = 3000;
const ENRICH_TIMEOUT_MS = 4000;
const MAX_ANCHOR_LOOKUPS = 5;

const cache = new Map<string, string | null>();

async function queryWikiSummary(lang: "pt" | "en", title: string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<string | null> {
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.trim().replace(/\s+/g, "_"))}`;
  try {
    const sig = signal ? AbortSignal.any([AbortSignal.timeout(WIKI_TIMEOUT_MS), signal]) : AbortSignal.timeout(WIKI_TIMEOUT_MS);
    const res = await fetchImpl(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal: sig,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { originalimage?: { source?: string }; thumbnail?: { source?: string } } | null;
    const img = data?.originalimage?.source ?? data?.thumbnail?.source;
    return img && /^https?:\/\//.test(img) ? img : null;
  } catch {
    return null;
  }
}

/** Busca imagem pública na Wikipedia (pt primeiro, fallback en) para destinos e pontos turísticos sem foto. */
export async function fetchWikiImage(title: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<string | null> {
  const key = title.trim().toLowerCase();
  if (!key) return null;
  if (fetchImpl === fetch && cache.has(key)) return cache.get(key) ?? null;

  const pt = await queryWikiSummary("pt", title, fetchImpl, signal);
  const found = pt ?? (await queryWikiSummary("en", title, fetchImpl, signal));
  if (fetchImpl === fetch) cache.set(key, found);
  return found;
}

/**
 * Enriquece a viagem com capa do destino e fotos de até 5 âncoras principais que ainda não têm `image`
 * (ex.: vindas do OpenStreetMap), dentro de um teto curto de 4 s para nunca travar a geração.
 */
export async function enrichTripImages(
  opts: { destinationName?: string; places: Place[]; anchorIds: string[] },
  fetchImpl: typeof fetch = fetch,
): Promise<{ coverImage?: string; places: Place[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENRICH_TIMEOUT_MS);

  try {
    const byId = new Map(opts.places.map((p) => [p.id, p]));
    const needPhoto = opts.anchorIds
      .map((id) => byId.get(id))
      .filter((p): p is Place => !!p && !p.image)
      .slice(0, MAX_ANCHOR_LOOKUPS);

    const [cover, ...anchorImgs] = await Promise.all([
      opts.destinationName ? fetchWikiImage(opts.destinationName, fetchImpl, controller.signal) : Promise.resolve(null),
      ...needPhoto.map((p) => fetchWikiImage(p.name, fetchImpl, controller.signal)),
    ]);

    const updated = new Map<string, string>();
    needPhoto.forEach((p, i) => {
      const img = anchorImgs[i];
      if (img) updated.set(p.id, img);
    });

    const places = updated.size
      ? opts.places.map((p) => (updated.has(p.id) ? { ...p, image: updated.get(p.id) } : p))
      : opts.places;

    return { ...(cover ? { coverImage: cover } : {}), places };
  } catch {
    return { places: opts.places };
  } finally {
    clearTimeout(timer);
  }
}
