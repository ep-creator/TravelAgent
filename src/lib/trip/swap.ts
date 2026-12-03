import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { haversineM, searchPlaces, type LatLng, type Place, type PlaceKind } from "@/lib/tools/places";
import { withWalkTimes } from "./build";
import { BREAKFAST_TITLE, isMealKind, MEAL_KINDS, MEAL_RADIUS_M } from "./meals";
import type { Item, Slot, Trip } from "./schema";

export class SwapError extends Error {}

const MAX_OPTIONS = 3;
const MAX_CANDIDATES = 25;

const KINDS_BY_SLOT: Record<Slot, PlaceKind[]> = {
  morning: ["sight", "museum", "viewpoint", "park", "market", "cafe"],
  lunch: ["food", "cafe", "market"],
  afternoon: ["sight", "museum", "viewpoint", "park", "cafe", "market"],
  sunset: ["viewpoint", "park", "sight", "cafe", "nightlife"],
  evening: ["food", "nightlife", "cafe"],
};

const OptionsSchema = z.object({
  options: z.array(
    z.object({
      placeId: z.string(),
      why: z.string().describe("1 frase: por que atende ao pedido"),
      tip: z.string().nullable().optional().describe("Dica prática curta para este lugar, ou null"),
      durationMin: z.number().int().min(10).max(480).nullable().optional().describe("Duração sugerida em minutos, ou null"),
    }),
  ),
});

export type SwapOption = { place: Place; why: string; tip?: string; durationMin?: number };

const isHotelBreakfast = (it: Item) => it.role === "meal" && !it.placeId && it.title === BREAKFAST_TITLE;

function locate(trip: Trip, day: number, index: number) {
  const d = trip.days.find((x) => x.n === day);
  const item = d?.items[index];
  if (!d || !item) throw new SwapError("Essa atividade não existe no roteiro.");
  if (isHotelBreakfast(item)) throw new SwapError("O café da manhã é no hotel.");
  return { d, item };
}

export async function suggestSwaps(opts: {
  trip: Trip;
  day: number;
  index: number;
  request: string;
  model: LanguageModel;
  fetchImpl?: typeof fetch;
}): Promise<{ options: SwapOption[] }> {
  const { trip, day, index, request, model, fetchImpl = fetch } = opts;
  const { d, item } = locate(trip, day, index);
  const byId = new Map(trip.places.map((p) => [p.id, p]));
  const usedIds = new Set(trip.days.flatMap((x) => x.items.map((it) => it.placeId)).filter(Boolean) as string[]);
  const own = item.placeId ? byId.get(item.placeId) : undefined;
  // a parada com lugar mais próxima antes desta
  const beforeItem = d.items.slice(0, index).reverse().find((it) => it.placeId && byId.has(it.placeId));
  const before = beforeItem ? byId.get(beforeItem.placeId!) : undefined;

  // de onde medir a distância e quais lugares servem, conforme o papel do item
  let anchor: LatLng | null;
  let anchorLabel = "da parada anterior";
  let source: Place[];
  let accepts: (p: Place) => boolean;
  if (item.role === "anchor" || item.role === "secondary") {
    // atração: outra atração da mesma base (as do roteiro + busca nova perto quando há pedido ou poucas opções)
    const base = trip.frame?.bases.find((b) => b.id === d.base);
    anchor = before ?? own ?? base ?? trip.profile.destination ?? null;
    accepts = (p) => !!base && (p.baseId ? p.baseId === base.id : p.area === base.name) && !isMealKind(p.kind);
    const localCount = trip.places.filter((p) => !usedIds.has(p.id) && accepts(p)).length;
    if (anchor && base && (request.trim().length > 0 || localCount < 6)) {
      const fresh = await searchPlaces(
        { latitude: anchor.latitude, longitude: anchor.longitude, radiusM: 3500, kinds: ["sight", "museum", "park", "viewpoint", "nightlife"], limit: 20 },
        fetchImpl,
        { deadline: Date.now() + 8000 },
      );
      source = [
        ...trip.places,
        ...(fresh.ok ? fresh.places.map((p) => ({ ...p, area: base.name, baseId: base.id })) : []),
      ];
    } else {
      source = trip.places;
    }
  } else if (item.role === "meal") {
    // refeição: comida a até 800 m da âncora perto da qual ela fica
    const near = item.near !== undefined ? d.items[item.near] : undefined;
    const nearPlace = near?.placeId ? byId.get(near.placeId) : undefined;
    anchor = nearPlace ?? own ?? trip.profile.destination ?? null;
    if (nearPlace) anchorLabel = `de ${nearPlace.name}`;
    if (!anchor) throw new SwapError("A viagem não tem destino definido.");
    const fresh = await searchPlaces(
      { latitude: anchor.latitude, longitude: anchor.longitude, radiusM: MEAL_RADIUS_M, kinds: [...MEAL_KINDS], limit: 20 },
      fetchImpl,
    );
    source = [...trip.places, ...(fresh.ok ? fresh.places : [])];
    const at = anchor;
    accepts = (p) => isMealKind(p.kind) && haversineM(at, p) <= MEAL_RADIUS_M;
  } else {
    // viagem antiga (sem papel): a parada anterior; senão a própria; senão o destino
    anchor = before ?? own ?? trip.profile.destination ?? null;
    if (!anchor) throw new SwapError("A viagem não tem destino definido.");
    const kinds = KINDS_BY_SLOT[item.slot];
    const fresh = await searchPlaces({ latitude: anchor.latitude, longitude: anchor.longitude, radiusM: 1500, kinds, limit: 20 }, fetchImpl);
    source = [...trip.places, ...(fresh.ok ? fresh.places : [])];
    accepts = (p) => kinds.includes(p.kind);
  }
  if (!anchor) throw new SwapError("A viagem não tem destino definido.");

  const pool = new Map<string, Place>();
  for (const p of source) {
    if (!usedIds.has(p.id) && accepts(p) && !pool.has(p.id)) pool.set(p.id, p);
  }
  const from = anchor;
  const candidates = [...pool.values()]
    .map((p) => ({ p, dist: haversineM(from, p) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, MAX_CANDIDATES);
  if (!candidates.length) return { options: [] };

  const aliasToPlace = new Map<string, Place>();
  const list = candidates
    .map(({ p, dist }, ci) => {
      const alias = `C${ci + 1}`;
      aliasToPlace.set(alias, p);
      const rating = p.rating !== undefined ? ` | nota ${p.rating}${p.reviews !== undefined ? ` (${p.reviews})` : ""}` : "";
      const hours = p.openingHours ? ` | horário: ${p.openingHours}` : "";
      const closed = p.closedDays?.length ? ` | fecha ${p.closedDays.join(",")}` : "";
      return `- ${alias} | ${p.name} | ${p.kind}${p.cuisine ? ` (${p.cuisine})` : ""} | ${dist} m${rating}${hours}${closed}`;
    })
    .join("\n");
  let picked: { placeId: string; why: string; tip?: string | null; durationMin?: number | null }[] = [];
  try {
    const { output } = await generateText({
      model,
      output: Output.object({ schema: OptionsSchema }),
      maxRetries: 1,
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
      prompt: `O viajante quer trocar esta atividade do dia ${day} (${item.slot}): "${item.title}".
Pedido dele: "${request || "uma alternativa"}".
Perfil (JSON): ${JSON.stringify(trip.profile)}

Escolha até ${MAX_OPTIONS} opções SOMENTE desta lista de lugares reais, usando o código curto (ex.: "C1") em placeId:
${list}

Para cada uma, explique em 1 frase por que atende ao pedido, e (para atrações/passeios) dê uma dica prática curta em "tip" e "durationMin" realista em minutos. Pode citar uma faixa de preço estimada, dizendo que é estimativa. Não invente horários nem notas.`,
    });
    picked = output.options;
  } catch {
    picked = [];
  }

  const seen = new Set<string>();
  let options: SwapOption[] = picked
    .map((o) => {
      const place = aliasToPlace.get(o.placeId.trim().toUpperCase()) ?? pool.get(o.placeId);
      return place ? { ...o, place } : null;
    })
    .filter((o): o is NonNullable<typeof o> => o !== null && o.place.id !== item.placeId && !seen.has(o.place.id) && !!seen.add(o.place.id))
    .slice(0, MAX_OPTIONS)
    .map((o) => ({
      place: o.place,
      why: o.why,
      ...(o.tip ? { tip: o.tip } : {}),
      ...(o.durationMin ? { durationMin: o.durationMin } : {}),
    }));

  if (!options.length) {
    options = candidates.slice(0, MAX_OPTIONS).map(({ p, dist }) => ({
      place: p,
      why: `Fica perto ${anchorLabel} (${dist < 1000 ? `${dist} m` : `${(dist / 1000).toFixed(1)} km`}).`,
    }));
  }
  return { options };
}

export function applySwap(
  trip: Trip,
  day: number,
  index: number,
  place: Place,
  why: string,
  extra?: { tip?: string; durationMin?: number },
): Trip {
  const { item } = locate(trip, day, index);
  const places = trip.places.some((p) => p.id === place.id) ? trip.places : [...trip.places, place];
  const byId = new Map(places.map((p) => [p.id, p]));
  /** Refeição presa a esta âncora: fica se ainda estiver a até 800 m da nova; senão vira "Livre perto de <nova>". */
  const refit = (it: Item): Item => {
    if (item.role !== "anchor" || it.role !== "meal" || it.near !== index) return it;
    const at = it.placeId ? byId.get(it.placeId) : undefined;
    if (at && haversineM(at, place) <= MEAL_RADIUS_M) return it;
    return { ...it, placeId: null, title: `Livre perto de ${place.name}`, note: `Por conta de vocês, perto de ${place.name}.`, price: null };
  };
  return {
    ...trip,
    places,
    days: trip.days.map((d) =>
      d.n !== day
        ? d
        : withWalkTimes(
            {
              ...d,
              items: d.items.map((it, i) => {
                if (i !== index) return refit(it);
                const { tip: oldTip, durationMin: oldDuration, ...baseIt } = it;
                void oldTip;
                void oldDuration;
                return {
                  ...baseIt,
                  placeId: place.id,
                  title: place.name,
                  note: why,
                  price: null,
                  ...(extra?.tip ? { tip: extra.tip } : {}),
                  ...(extra?.durationMin !== undefined ? { durationMin: extra.durationMin } : {}),
                };
              }),
            },
            byId,
          ),
    ),
  };
}
