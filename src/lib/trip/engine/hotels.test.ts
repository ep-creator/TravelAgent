import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetServerHealth } from "@/lib/tools/places";
import { lodgingTrip, luganodante, routedFetch } from "./__fixtures__/trip";
import { findHotelByName, frameText, searchHotels } from "./hotels";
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
    const inPorto = { properties: [{ ...luganodante.properties[0], name: "Hotel Luganodante Porto", gps_coordinates: { latitude: 41.145, longitude: -8.61 } }] };
    const f = routedFetch({ google: inPorto });
    const stays = await searchHotels(trip, { base: "Porto" }, ctxOf(f));
    expect(stays.map((s) => s.name)).toEqual(["Hotel Luganodante Porto"]);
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

  it("só oferece o que o pinHotel aceitaria: longe da base ou de nome genérico fica de fora; o nome oferecido, fixado, dá certo (I4)", async () => {
    const at = (name: string, latitude: number, longitude: number) => ({ name, gps_coordinates: { latitude, longitude }, rate_per_night: { extracted_lowest: 300 } });
    const google = {
      properties: [
        at("Hotel Luganodante Lisboa", 38.714, -9.135),
        at("Hotel Luganodante Lisboa São Paulo", -23.55, -46.63),
        at("Hotel Lisboa", 38.715, -9.136),
        at("Pousada", 38.716, -9.137),
      ],
    };
    const f = routedFetch({ google, geocode: {} });
    const stays = await searchHotels(lodgingTrip(), { base: "lisboa", query: "Luganodante" }, ctxOf(f));
    expect(stays.map((s) => s.name)).toEqual(["Hotel Luganodante Lisboa"]);
    const { applyOps } = await import("./apply");
    const out = await applyOps(lodgingTrip(), [{ kind: "pinHotel", base: "lisboa", name: stays[0].name }], ctxOf(f));
    expect(out.trip.frame?.bases[0].areas[0].stays[0].name).toBe("Hotel Luganodante Lisboa");
    expect(out.changes[0].label).toBe("Hotel escolhido: Hotel Luganodante Lisboa.");
  });

  it("o teto de buscas do turno (ctx.budget) vale entre as chamadas: esgotado, a busca seguinte não chama a SerpApi (I2c)", async () => {
    const { SearchBudget } = await import("@/lib/sources/serpapi");
    const budget = new SearchBudget(1);
    const f = routedFetch({ google: luganodante });
    await searchHotels(lodgingTrip(), { base: "lisboa" }, { ...ctxOf(f), budget });
    expect(urls(f).filter((u) => u.includes("serpapi"))).toHaveLength(1);
    expect(budget.remaining).toBe(0);
    await searchHotels(lodgingTrip(), { base: "Porto" }, { ...ctxOf(f), budget });
    const { applyOps } = await import("./apply");
    await applyOps(lodgingTrip(), [{ kind: "pinHotel", base: "lisboa", name: "Hotel Outro Nome" }], { ...ctxOf(f), budget }).catch(() => undefined);
    expect(urls(f).filter((u) => u.includes("serpapi"))).toHaveLength(1);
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
    const f = routedFetch({ google: named("Pousada Sol", "Hotel Splendide Plaza", "Hotel Splendide") });
    expect((await findHotelByName(lodgingTrip(), "lisboa", "Hotel Splendide", ctxOf(f))).name).toBe("Hotel Splendide");
  });

  it("pedido só com palavras genéricas ou a cidade da base não casa e nem busca", async () => {
    const lugano = lodgingTrip();
    lugano.frame!.bases[0].name = "Lugano";
    for (const [trip, name] of [[lodgingTrip(), "Hotel"], [lodgingTrip(), "Pousada"], [lugano, "Hotel Lugano"], [lodgingTrip(), "  de  "]] as const) {
      const f = routedFetch({ google: named("Hotel Lugano Centro", "Hotel Splendide"), geocode: {} });
      await expect(findHotelByName(trip, "lisboa", name, ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
      expect(f).not.toHaveBeenCalled();
    }
  });

  it("nome curto contido no pedido (Hotel, Ibis) não é escolhido", async () => {
    const f = routedFetch({ google: named("Hotel", "Ibis"), geocode: {} });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Lisboa Plaza", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
  });

  it("nome a que falta uma palavra pedida não é aceito (Hotel Lisboa ≠ Hotel Lisboa Centro)", async () => {
    const f = routedFetch({ google: named("Hotel Lisboa"), geocode: {} });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Lisboa Centro", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
  });

  it("por palavras inteiras: Hotel Luganodante não casa com Hotel Lugano, nem ibis com Hotel Ibisco", async () => {
    const f = routedFetch({ google: named("Hotel Lugano", "Hotel Ibisco"), geocode: {} });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Luganodante", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
    await expect(findHotelByName(lodgingTrip(), "lisboa", "ibis", ctxOf(f))).rejects.toBeInstanceOf(TripOpError);
  });

  it("Hotel Ibis Lugano casa com ibis Lugano Paradiso (palavras genéricas e a cidade da base não contam)", async () => {
    const f = routedFetch({ google: named("Hotel Lugano Dante", "ibis Lugano Paradiso") });
    const lugano = lodgingTrip();
    lugano.frame!.bases[0].name = "Lugano";
    expect((await findHotelByName(lugano, "lisboa", "Hotel Ibis Lugano", ctxOf(f))).name).toBe("ibis Lugano Paradiso");
    // em outra cidade, "lugano" é palavra pedida e também está no nome
    expect((await findHotelByName(lodgingTrip(), "lisboa", "Hotel Ibis Lugano", ctxOf(f))).name).toBe("ibis Lugano Paradiso");
  });

  it("ordem não importa e o nome com menos palavras a mais vence", async () => {
    const f = routedFetch({ google: named("Hotel Ibis Lisboa Parque das Nações", "Ibis Parque", "Hotel Baixa Sol") });
    expect((await findHotelByName(lodgingTrip(), "lisboa", "ibis", ctxOf(f))).name).toBe("Ibis Parque");
    expect((await findHotelByName(lodgingTrip(), "lisboa", "Sol, Baixa!", ctxOf(f))).name).toBe("Hotel Baixa Sol");
  });

  it("geocódigo com nome que não casa com o pedido → não achou", async () => {
    const geo = { results: [{ id: 1, name: "Rua Augusta", latitude: 38.715, longitude: -9.136 }] };
    const f = routedFetch({ google: {}, geocode: geo });
    await expect(findHotelByName(lodgingTrip(), "lisboa", "Hotel Luganodante", ctxOf(f))).rejects.toThrow("Não achei");
  });

  it("geocódigo: a estimativa leva o nome do lugar achado", async () => {
    const geo = { results: [{ id: 1, name: "Hotel Luganodante", latitude: 38.715, longitude: -9.136 }] };
    const f = routedFetch({ google: {}, geocode: geo });
    expect((await findHotelByName(lodgingTrip(), "lisboa", "luganodante", ctxOf(f))).name).toBe("Hotel Luganodante");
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
    const long = `Hotel ${"A".repeat(200)}`;
    const geo = { results: [{ id: 1, name: long, latitude: 38.715, longitude: -9.136 }] };
    const f = routedFetch({ google: {}, geocode: geo });
    const s = await findHotelByName(lodgingTrip(), "lisboa", long, ctxOf(f));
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

  it("signal abortado durante o geocódigo: interrompe o pedido e não diz que o hotel não existe", async () => {
    const ac = new AbortController();
    let seen: AbortSignal | null | undefined;
    const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes("open-meteo")) return new Response("{}");
      seen = init?.signal;
      ac.abort();
      throw ac.signal.reason;
    });
    const out = findHotelByName(lodgingTrip(), "lisboa", "Hotel X", { ...ctxOf(f), signal: ac.signal });
    await expect(out).rejects.toThrow(frameText(lodgingTrip()).aborted);
    expect(seen?.aborted).toBe(true);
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
