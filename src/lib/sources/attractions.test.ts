import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fixture from "./__fixtures__/google_maps_search.json";
import { findAttractions, findFood } from "./attractions";
import { SearchBudget } from "./serpapi";
import { haversineM, PlaceSchema, resetServerHealth } from "../tools/places";

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "attractions-test-"));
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

const base = { base: "Midtown", latitude: 40.7455, longitude: -73.9857, interests: ["arte"], avoid: [] as string[] };

const ctx = (fetchImpl: typeof fetch, max = 10) => ({
  budget: new SearchBudget(max),
  fetchImpl,
  cacheDir: join(dir, "cache"),
  usageFile: join(dir, "usage.json"),
});

const jsonFetch = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
const urls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String(c[0]));
const serpUrls = (f: ReturnType<typeof vi.fn>) => urls(f).filter((u) => u.includes("serpapi.com"));

const node = (id: number, name: string, lat: number, lon: number, tags: Record<string, string> = {}) => ({
  type: "node",
  id,
  lat,
  lon,
  tags: { name, tourism: "attraction", ...tags },
});
const overpassFetch = (elements: unknown[]) => vi.fn(async () => new Response(JSON.stringify({ elements }), { status: 200 }));

describe("findAttractions (Google Maps)", () => {
  it("filtra comida e hotel, ordena por avaliações e marca source google", async () => {
    const f = jsonFetch(fixture);
    const r = await findAttractions(base, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("google");
    expect(r.places.length).toBeGreaterThan(0);
    for (const p of r.places) {
      expect(["food", "cafe"]).not.toContain(p.kind);
      expect(p.source).toBe("google");
    }
    const names = r.places.map((p) => p.name);
    expect(names).not.toContain("Hotel Pennsylvania");
    expect(names).not.toContain("Joe's Pizza Broadway");
    expect(names).not.toContain("Macy's Herald Square");
    expect(r.places[0].name).toBe("Empire State Building");
    const reviews = r.places.map((p) => p.reviews ?? 0);
    expect(reviews).toEqual([...reviews].sort((a, b) => b - a));
  });

  it("mapeia o tipo do Google para kind", async () => {
    const r = await findAttractions(base, ctx(jsonFetch(fixture) as unknown as typeof fetch));
    const kind = (n: string) => r.places.find((p) => p.name === n)?.kind;
    expect(kind("Empire State Building")).toBe("sight");
    expect(kind("Bryant Park")).toBe("park");
    expect(kind("The Morgan Library & Museum")).toBe("museum");
    expect(kind("Top of the Rock")).toBe("viewpoint");
  });

  it("pede ll com 13z, sem gl=br, e a busca por atrações turísticas com a base antes da do interesse", async () => {
    const f = jsonFetch(fixture);
    await findAttractions(base, ctx(f as unknown as typeof fetch));
    const u = serpUrls(f).map((s) => new URL(s).searchParams);
    expect(u).toHaveLength(2);
    expect(u[0].get("engine")).toBe("google_maps");
    expect(u[0].get("type")).toBe("search");
    expect(u[0].get("ll")).toBe("@40.7455,-73.9857,13z");
    expect(u[0].get("gl")).toBeNull();
    expect(u[0].get("q")).toBe("atrações turísticas Midtown");
    expect(u[1].get("q")).toBe("arte Midtown");
  });

  it("com SearchBudget(1) faz só a busca de atrações turísticas", async () => {
    const f = jsonFetch(fixture);
    const r = await findAttractions(base, ctx(f as unknown as typeof fetch, 1));
    expect(serpUrls(f)).toHaveLength(1);
    expect(new URL(serpUrls(f)[0]).searchParams.get("q")).toBe("atrações turísticas Midtown");
    expect(r.source).toBe("google");
  });

  it("limita a 2 buscas extras por interesse", async () => {
    const f = jsonFetch(fixture);
    await findAttractions({ ...base, interests: ["arte", "história", "música"] }, ctx(f as unknown as typeof fetch));
    expect(serpUrls(f)).toHaveLength(3);
  });

  it("inclui até 2 buscas por âncoras e 2 por dayTrips sem repetir", async () => {
    const f = jsonFetch(fixture);
    await findAttractions(
      {
        ...base,
        interests: ["arte"],
        anchors: ["Arte", "Top of the Rock", "Brooklyn Bridge", "Met Museum"],
        dayTrips: ["Muir Woods", "Sausalito", "Half Moon Bay"],
      },
      ctx(f as unknown as typeof fetch),
    );
    const queries = serpUrls(f).map((u) => new URL(u).searchParams.get("q"));
    expect(queries).toEqual([
      "atrações turísticas Midtown",
      "arte Midtown",
      "Top of the Rock Midtown",
      "Brooklyn Bridge Midtown",
      "Muir Woods Midtown",
      "Sausalito Midtown",
    ]);
  });

  it("filtra resultados do Google fora do raio de 80 km da base", async () => {
    const sf = { base: "San Francisco", latitude: 37.7749, longitude: -122.4194, interests: [], avoid: [] as string[] };
    const data = {
      local_results: [
        { title: "Cristo Redentor", gps_coordinates: { latitude: -22.9519, longitude: -43.2105 }, rating: 4.9, reviews: 200000, type: "Tourist attraction" },
        { title: "Golden Gate Bridge", gps_coordinates: { latitude: 37.8199, longitude: -122.4783 }, rating: 4.8, reviews: 99000, type: "Tourist attraction" },
      ],
    };
    const r = await findAttractions(sf, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.places.map((p) => p.name)).toEqual(["Golden Gate Bridge"]);
  });

  it("ordena atrações por qualidade (nota × log10(avaliações)) e completa com OSM se < 8", async () => {
    const data = {
      local_results: [
        { title: "Baixa Nota Popular", place_id: "a", gps_coordinates: { latitude: 40.7455, longitude: -73.9857 }, rating: 2.5, reviews: 9000, type: "Tourist attraction" },
        { title: "Alta Nota Boa", place_id: "b", gps_coordinates: { latitude: 40.748, longitude: -73.9857 }, rating: 4.9, reviews: 5000, type: "Museum" },
      ],
    };
    const dualFetch = vi.fn(async (url: string) => {
      if (String(url).includes("serpapi.com")) return new Response(JSON.stringify(data), { status: 200 });
      return new Response(
        JSON.stringify({ elements: [node(10, "Parque OSM", 40.749, -73.9857, { tourism: "attraction", wikidata: "Q1" })] }),
        { status: 200 },
      );
    });
    const r = await findAttractions({ ...base, interests: [] }, ctx(dualFetch as unknown as typeof fetch));
    expect(r.source).toBe("google");
    expect(r.places.map((p) => p.name)).toEqual(["Alta Nota Boa", "Baixa Nota Popular", "Parque OSM"]);
  });

  it("remove duplicados a menos de 50 m com o mesmo nome", async () => {
    const dup = {
      local_results: [
        { title: "Museu X", gps_coordinates: { latitude: 40.7455, longitude: -73.9857 }, reviews: 100, type: "Museum" },
        { title: "Museu X", gps_coordinates: { latitude: 40.74577, longitude: -73.9857 }, reviews: 50, type: "Museum" },
      ],
    };
    expect(haversineM({ latitude: 40.7455, longitude: -73.9857 }, { latitude: 40.74577, longitude: -73.9857 })).toBeLessThan(50);
    const r = await findAttractions({ ...base, interests: [] }, ctx(jsonFetch(dup) as unknown as typeof fetch));
    expect(r.places).toHaveLength(1);
    expect(r.places[0].reviews).toBe(100);
  });

  it("mapeia thumbnail do Google para place.image quando válido", async () => {
    const data = {
      local_results: [
        {
          title: "Golden Gate Bridge",
          place_id: "gg",
          gps_coordinates: { latitude: 37.8199, longitude: -122.4783 },
          reviews: 99000,
          type: "Tourist attraction",
          thumbnail: "https://lh3.googleusercontent.com/gg.jpg",
        },
      ],
    };
    const r = await findAttractions(
      { ...base, base: "San Francisco", latitude: 37.8, longitude: -122.45, interests: [] },
      ctx(jsonFetch(data) as unknown as typeof fetch),
    );
    expect(r.places[0].image).toBe("https://lh3.googleusercontent.com/gg.jpg");
  });

  it("avoid fica com o prompt da planejadora: não filtra aqui", async () => {
    const r = await findAttractions({ ...base, avoid: ["museu", "museum"] }, ctx(jsonFetch(fixture) as unknown as typeof fetch));
    expect(r.places.map((p) => p.name)).toContain("The Morgan Library & Museum");
  });

  it("mantém nomes não latinos distintos", async () => {
    const data = {
      local_results: [
        { title: "浅草寺", gps_coordinates: { latitude: 35.7148, longitude: 139.7967 }, reviews: 10, type: "Buddhist temple" },
        { title: "明治神宫", gps_coordinates: { latitude: 35.6764, longitude: 139.6993 }, reviews: 5, type: "Shinto shrine" },
      ],
    };
    const r = await findAttractions(
      { ...base, base: "Tokyo", latitude: 35.68, longitude: 139.76, interests: [] },
      ctx(jsonFetch(data) as unknown as typeof fetch),
    );
    expect(r.places.map((p) => p.name)).toEqual(["浅草寺", "明治神宫"]);
  });

  it("nome igual só duplica a menos de 300 m", async () => {
    const mk = (lat: number) => ({ title: "Praça da Matriz", gps_coordinates: { latitude: lat, longitude: -73.9857 }, reviews: 10, type: "Park" });
    const perto = await findAttractions({ ...base, interests: [] }, ctx(jsonFetch({ local_results: [mk(40.7455), mk(40.7475)] }) as unknown as typeof fetch));
    expect(perto.places).toHaveLength(1); // ~222 m
    const longe = await findAttractions({ ...base, interests: [] }, { ...ctx(jsonFetch({ local_results: [mk(40.7455), mk(40.7495)] }) as unknown as typeof fetch), cacheDir: join(dir, "cache2") });
    expect(longe.places).toHaveLength(2); // ~445 m
  });

  it("só o tipo principal exclui: museu com Gift shop e Cafe fica", async () => {
    const data = {
      local_results: [
        { title: "Museu do Café", gps_coordinates: { latitude: 40.7455, longitude: -73.9857 }, reviews: 10, type: "Museum", types: ["Museum", "Gift shop", "Cafe"] },
        { title: "Oficina", gps_coordinates: { latitude: 40.76, longitude: -73.9857 }, reviews: 10, type: "Workshop" },
      ],
    };
    const r = await findAttractions({ ...base, interests: [] }, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.places.map((p) => p.name)).toEqual(["Museu do Café", "Oficina"]);
  });

  it("types[0] vale quando não há type", async () => {
    const data = {
      local_results: [{ title: "Loja X", gps_coordinates: { latitude: 40.7455, longitude: -73.9857 }, reviews: 10, types: ["Gift shop", "Museum"] }],
    };
    const r = await findAttractions({ ...base, interests: [] }, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.places).toHaveLength(0);
  });

  it("tipos em pt-BR: mantém atrações, exclui loja, pizzaria, cafeteria, estacionamento", async () => {
    const tipos: [string, string][] = [
      ["Atração turística", "sight"],
      ["Museu", "museum"],
      ["Mirante", "viewpoint"],
      ["Parque", "park"],
      ["Mercado", "sight"],
      ["Loja de departamentos", "-"],
      ["Pizzaria", "-"],
      ["Cafeteria", "-"],
      ["Estacionamento", "-"],
      ["Parking", "-"],
      ["Locadora de carros", "-"],
    ];
    const data = {
      local_results: tipos.map(([type], i) => ({
        title: `Lugar ${i}`,
        gps_coordinates: { latitude: 40.7455 + i * 0.01, longitude: -73.9857 },
        reviews: 100 - i,
        type,
      })),
    };
    const r = await findAttractions({ ...base, interests: [] }, ctx(jsonFetch(data) as unknown as typeof fetch));
    const got = Object.fromEntries(r.places.map((p) => [p.name, p.kind]));
    expect(got).toEqual({ "Lugar 0": "sight", "Lugar 1": "museum", "Lugar 2": "viewpoint", "Lugar 3": "park", "Lugar 4": "sight" });
  });
});

describe("findAttractions (OpenStreetMap)", () => {
  it("sem chave, atração com wikidata vem primeiro mesmo mais distante", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = overpassFetch([
      node(1, "Perto A", 40.7460, -73.9857),
      node(2, "Perto B", 40.7470, -73.9857),
      node(3, "Longe famosa", 40.76, -73.9857, { wikidata: "Q9188" }),
    ]);
    const r = await findAttractions(base, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("osm");
    expect(r.places.map((p) => p.name)).toEqual(["Longe famosa", "Perto A", "Perto B"]);
    expect(r.places.every((p) => p.source === "osm")).toBe(true);
  });

  it("corta em limit", async () => {
    delete process.env.SERP_API_API_KEY;
    const els = Array.from({ length: 5 }, (_, i) => node(i + 1, `Lugar ${i}`, 40.7456 + i * 0.001, -73.9857));
    const r = await findAttractions({ ...base, limit: 2 }, ctx(overpassFetch(els) as unknown as typeof fetch));
    expect(r.places).toHaveLength(2);
  });

  it("OSM com duas entradas a 30 m e mesmo nome devolve 1", async () => {
    delete process.env.SERP_API_API_KEY;
    const els = [
      node(1, "Praça Central", 40.7455, -73.9857, { tourism: "viewpoint" }),
      node(2, "Praça Central", 40.74577, -73.9857, { tourism: "attraction" }),
    ];
    const r = await findAttractions(base, ctx(overpassFetch(els) as unknown as typeof fetch));
    expect(r.places).toHaveLength(1);
  });
});

describe("findFood", () => {
  const foodQ = { latitude: 40.7455, longitude: -73.9857, radiusM: 800 };

  it("devolve só comida do Google, ordenada por nota e avaliações, até 6", async () => {
    const f = jsonFetch(fixture);
    const r = await findFood(foodQ, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("google");
    expect(r.places.length).toBeGreaterThan(0);
    expect(r.places.length).toBeLessThanOrEqual(6);
    expect(r.places.every((p) => p.kind === "food" || p.kind === "cafe")).toBe(true);
    expect(r.places.map((p) => p.name)).not.toContain("Empire State Building");
    expect(r.places[0].name).toBe("Joe's Pizza Broadway");
    expect(r.places.find((p) => p.name === "Stumptown Coffee Roasters")?.kind).toBe("cafe");
    const sp = new URL(urls(f)[0]).searchParams;
    expect(sp.get("q")).toBe("restaurantes");
    expect(sp.get("ll")).toBe("@40.7455,-73.9857,16z");
  });

  it("sem chave cai no OSM com food e cafe", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = overpassFetch([
      node(1, "Cantina", 40.7460, -73.9857, { tourism: "", amenity: "restaurant" }),
      node(2, "Café Bom", 40.7480, -73.9857, { tourism: "", amenity: "cafe" }),
    ]);
    const r = await findFood(foodQ, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("osm");
    expect(r.places.map((p) => p.kind).sort()).toEqual(["cafe", "food"]);
  });

  it("não deduplica comida por nome ou distância, só por id repetido", async () => {
    const e = (id: string, lat: number) => ({ title: "Padaria Boa", place_id: id, gps_coordinates: { latitude: lat, longitude: -73.9857 }, rating: 4.5, reviews: 100, type: "Restaurant" });
    const data = { local_results: [e("a", 40.7455), e("b", 40.74551), e("a", 40.7455)] };
    const r = await findFood(foodQ, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.places.map((p) => p.id)).toEqual(["google:a", "google:b"]);
  });

  it("comida em pt-BR: Pizzaria e Cafeteria entram", async () => {
    const mk = (title: string, type: string, i: number) => ({ title, place_id: String(i), gps_coordinates: { latitude: 40.7455 + i * 0.01, longitude: -73.9857 }, rating: 4, reviews: 10, type });
    const data = { local_results: [mk("P", "Pizzaria", 1), mk("C", "Cafeteria", 2), mk("M", "Museu", 3)] };
    const r = await findFood(foodQ, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.places.map((p) => [p.name, p.kind]).sort()).toEqual([["C", "cafe"], ["P", "food"]]);
  });

  it("usa query customizada e classifica bar como nightlife quando solicitado", async () => {
    const data = {
      local_results: [{ title: "Bar Vista", place_id: "b1", gps_coordinates: { latitude: 40.7456, longitude: -73.9857 }, rating: 4.8, reviews: 250, type: "Cocktail bar" }],
    };
    const f = jsonFetch(data);
    const r = await findFood({ ...foodQ, query: "bares com vista", kinds: ["food", "cafe", "nightlife"] }, ctx(f as unknown as typeof fetch));
    expect(new URL(urls(f)[0]).searchParams.get("q")).toBe("bares com vista");
    expect(r.places[0]).toMatchObject({ name: "Bar Vista", kind: "nightlife" });
  });

  it("filtra restaurantes distantes fora de maxDistM", async () => {
    const data = {
      local_results: [
        { title: "Bistro Local", place_id: "f1", gps_coordinates: { latitude: 40.746, longitude: -73.9857 }, rating: 4.5, reviews: 100, type: "Restaurant" },
        { title: "Churrascaria Longe", place_id: "f2", gps_coordinates: { latitude: -23.55, longitude: -46.63 }, rating: 4.9, reviews: 9999, type: "Restaurant" },
      ],
    };
    const r = await findFood(foodQ, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.places.map((p) => p.name)).toEqual(["Bistro Local"]);
  });
});

describe("Metadados e filtragem avançada em findAttractions", () => {
  it("extrai closedDays, openingHours, description, openState e website de operating_hours", async () => {
    const data = {
      local_results: [
        {
          title: "Pinacoteca di Brera",
          place_id: "brera",
          gps_coordinates: { latitude: 45.472, longitude: 9.188 },
          rating: 4.8,
          reviews: 32000,
          type: "Museum",
          description: "Acervo de pintura italiana do Renascimento.",
          website: "https://pinacotecabrera.org",
          open_state: "Fecha em breve ⋅ 19:15",
          operating_hours: {
            monday: "Closed",
            tuesday: "8:30 AM–7:15 PM",
            wednesday: "8:30 AM–7:15 PM",
            thursday: "8:30 AM–7:15 PM",
            friday: "8:30 AM–7:15 PM",
            saturday: "8:30 AM–7:15 PM",
            sunday: "8:30 AM–7:15 PM",
          },
        },
      ],
    };
    const r = await findAttractions(
      { base: "Milão", latitude: 45.464, longitude: 9.19, interests: [], avoid: [] },
      ctx(jsonFetch(data) as unknown as typeof fetch),
    );
    expect(r.places[0]).toMatchObject({
      name: "Pinacoteca di Brera",
      description: "Acervo de pintura italiana do Renascimento.",
      website: "https://pinacotecabrera.org",
      openState: "Fecha em breve ⋅ 19:15",
      closedDays: ["mon"],
      openingHours: "ter–dom (fecha seg)",
    });
  });

  it("remove hotéis pelo título, pins da cidade pura e lojas de informação turística, mas preserva palácios e museus", async () => {
    const data = {
      local_results: [
        { title: "Grand Hotel Des Bains Kempinski", place_id: "h1", gps_coordinates: { latitude: 46.49, longitude: 9.83 }, reviews: 4000, type: "Tourist attraction" },
        { title: "St.Moritz", place_id: "c1", gps_coordinates: { latitude: 46.4908, longitude: 9.8355 }, reviews: 12000, type: "Tourist attraction" },
        { title: "St. Moritz Lobby Information & Shop", place_id: "i1", gps_coordinates: { latitude: 46.492, longitude: 9.836 }, reviews: 200, type: "Tourist attraction" },
        { title: "Navigli Craft Beer", place_id: "b1", gps_coordinates: { latitude: 46.491, longitude: 9.837 }, reviews: 600, type: "Tourist attraction" },
        { title: "Palácio Museum St. Moritz", place_id: "ok1", gps_coordinates: { latitude: 46.493, longitude: 9.838 }, reviews: 1500, type: "Museum" },
      ],
    };
    const r = await findAttractions(
      { base: "St. Moritz", latitude: 46.4908, longitude: 9.8355, interests: [], avoid: [] },
      ctx(jsonFetch(data) as unknown as typeof fetch),
    );
    expect(r.places.map((p) => p.name)).toEqual(["Palácio Museum St. Moritz"]);
  });
});

describe("PlaceSchema", () => {
  it("aceita Place antigo, sem campos novos", () => {
    const old = { id: "osm:node/1", name: "X", kind: "park", latitude: 1, longitude: 2, distanceM: 10 };
    expect(PlaceSchema.safeParse(old).success).toBe(true);
    expect(PlaceSchema.safeParse({ ...old, source: "google", rating: 4, reviews: 3, priceLevel: "$" }).success).toBe(true);
    expect(PlaceSchema.safeParse({ ...old, source: "bing" }).success).toBe(false);
  });
});

describe("findAttractions em inglês", () => {
  const hours = {
    local_results: [
      {
        title: "Pinacoteca di Brera",
        place_id: "brera",
        gps_coordinates: { latitude: 45.472, longitude: 9.188 },
        rating: 4.8,
        reviews: 32000,
        type: "Museum",
        operating_hours: { monday: "Closed", tuesday: "9–5", wednesday: "9–5", thursday: "9–5", friday: "9–5", saturday: "9–5", sunday: "9–5" },
      },
    ],
  };
  it("busca 'tourist attractions' com hl=en e escreve os horários em inglês", async () => {
    const f = jsonFetch(hours);
    const r = await findAttractions({ base: "Milan", latitude: 45.464, longitude: 9.19, interests: [], avoid: [] }, { ...ctx(f as unknown as typeof fetch), locale: "en" });
    const u = new URL(serpUrls(f)[0]);
    expect(u.searchParams.get("hl")).toBe("en");
    expect(u.searchParams.get("q")).toMatch(/^tourist attractions/);
    expect(r.places[0].openingHours).toBe("Tue–Sun (closed Mon)");
  });
  it("sem nada encontrado, a nota sai em inglês", async () => {
    const r = await findAttractions(
      { base: "Nowhere", latitude: 0, longitude: 0, interests: [], avoid: [] },
      { ...ctx(overpassFetch([]) as unknown as typeof fetch, 0), locale: "en" },
    );
    expect(r.note).toBe("Couldn't find attractions for Nowhere.");
  });
  it("findFood sem query em inglês busca 'restaurants' com hl=en", async () => {
    const f = jsonFetch(fixture);
    await findFood({ latitude: 40.7455, longitude: -73.9857, radiusM: 800 }, { ...ctx(f as unknown as typeof fetch), locale: "en" });
    const u = new URL(serpUrls(f)[0]);
    expect(u.searchParams.get("q")).toBe("restaurants");
    expect(u.searchParams.get("hl")).toBe("en");
  });
});
