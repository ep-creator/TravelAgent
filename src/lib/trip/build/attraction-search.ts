import type { Base } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import { findAttractions } from "@/lib/sources/attractions";
import type { Place } from "@/lib/tools/places";
import { isMealKind } from "./meals";
import type { SameCityBase } from "./place-match";

/** Orçamento, prazo e sinal de parar de uma busca, seja de atrações ou de comida. */
export type SearchContext = Parameters<typeof findAttractions>[1];

/**
 * Atrações de cada base, buscadas em paralelo. `byBase` é o acervo da base (as achadas agora e as do catálogo da mesma
 * cidade); `byId`, o catálogo da viagem com as novas somadas; `notes`, o que dizer quando a busca não achou nada.
 */
export async function searchAttractions(o: {
  bases: Base[];
  profile: TravelerProfile;
  /** Lugares que a viagem já tem. */
  catalog: Place[];
  sameCityBase: SameCityBase;
  /** Um por base, na mesma ordem: cada base tem o seu teto de buscas. */
  contexts: SearchContext[];
  signal?: AbortSignal;
}): Promise<{ byBase: Map<string, Place[]>; byId: Map<string, Place>; notes: string[] }> {
  const { bases, profile, catalog, sameCityBase, contexts, signal } = o;
  const byBase = new Map<string, Place[]>();
  const byId = new Map<string, Place>(catalog.map((p) => [p.id, p]));
  const notes: string[] = [];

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
        contexts[i],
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
  return { byBase, byId, notes };
}
