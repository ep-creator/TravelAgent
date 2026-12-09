import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetServerHealth } from "@/lib/tools/places";
import { lodgingTrip, luganodante, routedFetch } from "./__fixtures__/trip";
import { findHotelByName, searchHotels } from "./hotels";
import { TripOpError } from "./ops";

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "hotels-test-"));
  savedKey = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  resetServerHealth();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const ctxOf = (f: unknown) => ({ fetchImpl: f as typeof fetch, cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") });
const urls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String(c[0]));
const parkingLot = { elements: [{ type: "node", id: 9, lat: 38.7142, lon: -9.1352, tags: { amenity: "parking" } }] };

describe("searchHotels", () => {
  it("usa as datas reais da base e não altera a viagem", async () => {
    const trip = lodgingTrip();
    const before = JSON.stringify(trip);
    const f = routedFetch({ google: luganodante });
    const stays = await searchHotels(trip, { base: "Porto" }, ctxOf(f));
    expect(stays.map((s) => s.name)).toEqual(["Hotel Luganodante Lisboa"]);
    const u = new URL(urls(f).find((x) => x.includes("serpapi"))!);
    expect(u.searchParams.get("check_in_date")).toBe("2026-11-13"); // Lisboa tem 3 noites a partir de 11/10
    expect(u.searchParams.get("check_out_date")).toBe("2026-11-15");
    expect(u.searchParams.get("q")).toBe("Ribeira, Porto");
    expect(JSON.stringify(trip)).toBe(before);
  });

  it("repassa parking nearby quando a base tem carro (consulta ao Overpass)", async () => {
    const trip = lodgingTrip();
    trip.frame!.car.perBase.lisboa = { use: true, why: "" };
    const f = routedFetch({ google: luganodante, overpass: parkingLot });
    const stays = await searchHotels(trip, { base: "lisboa" }, ctxOf(f));
    expect(urls(f).some((x) => x.includes("overpass"))).toBe(true);
    expect(stays[0].parking).toBe("nearby");
  });

  it("sem carro, não consulta estacionamentos", async () => {
    const f = routedFetch({ google: luganodante, overpass: parkingLot });
    await searchHotels(lodgingTrip(), { base: "lisboa" }, ctxOf(f));
    expect(urls(f).some((x) => x.includes("overpass"))).toBe(false);
  });

  it("query troca o bairro no termo de busca", async () => {
    const f = routedFetch({ google: luganodante });
    await searchHotels(lodgingTrip(), { base: "lisboa", query: "perto do Rossio" }, ctxOf(f));
    expect(new URL(urls(f)[0]).searchParams.get("q")).toBe("perto do Rossio, Lisboa");
  });

  it("base inexistente → TripOpError; sem esqueleto → TripOpError", async () => {
    await expect(searchHotels(lodgingTrip(), { base: "Roma" }, ctxOf(routedFetch({})))).rejects.toBeInstanceOf(TripOpError);
    const trip = { ...lodgingTrip(), frame: undefined };
    await expect(searchHotels(trip, { base: "lisboa" }, ctxOf(routedFetch({})))).rejects.toThrow("Esta viagem não tem esqueleto para ajustar.");
  });
});

describe("findHotelByName", () => {
  it("escolhe o resultado do Google cujo nome dobrado contém o pedido", async () => {
    const f = routedFetch({ google: luganodante });
    const s = await findHotelByName(lodgingTrip(), "lisboa", "hotel LUGANODANTE", ctxOf(f));
    expect(s).toMatchObject({ name: "Hotel Luganodante Lisboa", source: "google" });
    expect(new URL(urls(f)[0]).searchParams.get("q")).toBe("hotel LUGANODANTE, Lisboa");
  });

  it("não filtra por café nem estacionamento da base", async () => {
    const trip = lodgingTrip();
    trip.frame!.car.perBase.lisboa = { use: true, why: "" };
    const f = routedFetch({ google: luganodante, overpass: parkingLot });
    await findHotelByName(trip, "lisboa", "Luganodante", ctxOf(f));
    expect(urls(f).some((x) => x.includes("overpass"))).toBe(false);
  });

  it("sem resultado no Google, geocodifica 'nome, base' e devolve estimativa com coordenadas", async () => {
    const geo = { results: [{ id: 1, name: "Hotel Luganodante", latitude: 38.715, longitude: -9.136 }] };
    const f = routedFetch({ google: {}, geocode: geo });
    const s = await findHotelByName(lodgingTrip(), "lisboa", "Hotel Luganodante", ctxOf(f));
    expect(s).toEqual({ name: "Hotel Luganodante", latitude: 38.715, longitude: -9.136, amenities: [], source: "estimate" });
    const g = urls(f).find((x) => x.includes("open-meteo"))!;
    expect(new URL(g).searchParams.get("name")).toBe("Hotel Luganodante, Lisboa");
  });

  it("nada achado → TripOpError com a mensagem localizada", async () => {
    const f = routedFetch({ google: {}, geocode: {} });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Fantasma", ctxOf(f))).rejects.toThrow('Não achei o hotel "Hotel Fantasma" em Lisboa.');
    const en = { ...lodgingTrip(), lang: "en" as const };
    await expect(findHotelByName(en, "lisboa", "Ghost", ctxOf(f))).rejects.toThrow('I couldn\'t find the hotel "Ghost" in Lisboa.');
  });

  const named = (...names: string[]) => ({ properties: names.map((name) => ({ name, rate_per_night: { extracted_lowest: 300 } })) });

  it("exato vence o que só contém o pedido, mesmo vindo depois de um não relacionado", async () => {
    const f = routedFetch({ google: named("Pousada Sol", "Hotel Lisboa Plaza", "Hotel Lisboa") });
    expect((await findHotelByName(lodgingTrip(), "lisboa", "Hotel Lisboa", ctxOf(f))).name).toBe("Hotel Lisboa");
  });

  it("nome curto contido no pedido (Hotel, Ibis) não é escolhido", async () => {
    const f = routedFetch({ google: named("Hotel", "Ibis"), geocode: {} });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Lisboa Plaza", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
  });

  it("nome contido no pedido com ≥ 60% do tamanho é aceito", async () => {
    const f = routedFetch({ google: named("Hotel Lisboa") });
    expect((await findHotelByName(lodgingTrip(), "lisboa", "Hotel Lisboa Centro", ctxOf(f))).name).toBe("Hotel Lisboa");
  });

  it("resultado do Google a mais de 50 km da base é descartado", async () => {
    const far = { properties: [{ name: "Hotel Luganodante", gps_coordinates: { latitude: -23.55, longitude: -46.63 } }] };
    const f = routedFetch({ google: far, geocode: {} });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Luganodante", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
  });

  it("geocódigo a 300 km da base → não achou", async () => {
    const geo = { results: [{ id: 1, name: "Hotel Luganodante", latitude: 41.15, longitude: -8.61 }] };
    const f = routedFetch({ google: {}, geocode: geo });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Luganodante", ctxOf(f))).rejects.toThrow("Não achei");
  });

  it("nome longo: a consulta do geocódigo fica em 120 caracteres e o erro é TripOpError", async () => {
    const geo = { results: [{ id: 1, name: "x", latitude: 38.715, longitude: -9.136 }] };
    const f = routedFetch({ google: {}, geocode: geo });
    const s = await findHotelByName(lodgingTrip(), "lisboa", `Hotel ${"A".repeat(200)}`, ctxOf(f));
    expect(s.source).toBe("estimate");
    const g = urls(f).find((x) => x.includes("open-meteo"))!;
    expect(new URL(g).searchParams.get("name")!.length).toBeLessThanOrEqual(120);
    expect(new URL(g).searchParams.get("name")!.endsWith(", Lisboa")).toBe(true);
  });

  it("geocódigo que lança vira TripOpError", async () => {
    const f = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("serpapi")) return new Response("{}");
      throw new Error("rede");
    });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel X", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
  });

  it("signal abortado depois da busca: rejeita sem chamar o geocódigo", async () => {
    const ac = new AbortController();
    const f = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("serpapi")) ac.abort();
      return new Response("{}");
    });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel X", { ...ctxOf(f), signal: ac.signal })).rejects.toBeInstanceOf(TripOpError);
    expect(urls(f as unknown as ReturnType<typeof vi.fn>).some((x) => x.includes("open-meteo") || x.includes("nominatim"))).toBe(false);
  });
});
