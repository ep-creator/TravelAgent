import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetServerHealth } from "@/lib/tools/places";
import { PlaceSearchQuerySchema, searchTripPlaces } from "./search-places";
import type { Trip } from "../schema";

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "trip-places-"));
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

const trip: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: {
    destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14, kind: "city" },
    inferred: [],
  },
  climate: null,
  places: [
    { id: "p-used", name: "Livraria Usada", kind: "sight", latitude: 38.711, longitude: -9.14, distanceM: 0, baseId: "lisboa", rating: 4.9, reviews: 500 },
    { id: "p-cat", name: "Livraria Ler Devagar", kind: "sight", latitude: 38.703, longitude: -9.178, distanceM: 0, baseId: "lisboa", rating: 4.7, reviews: 900 },
  ],
  days: [
    {
      n: 1,
      type: "normal",
      base: "lisboa",
      title: "Centro",
      summary: "",
      items: [{ slot: "morning", placeId: "p-used", title: "Livraria Usada", note: "", walkMinFromPrev: null, role: "anchor" }],
    },
  ],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

describe("PlaceSearchQuerySchema", () => {
  it("valida q, day e kind", () => {
    expect(PlaceSearchQuerySchema.parse({ q: "ramen", day: "2", kind: "food" })).toEqual({ q: "ramen", day: 2, kind: "food" });
    expect(PlaceSearchQuerySchema.safeParse({ q: "a" }).success).toBe(false);
  });
});

describe("searchTripPlaces", () => {
  it("combina acervo local + busca ao vivo, exclui lugares já no dia e ordena por correspondência", async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if ((url.searchParams.get("q") ?? "").includes("Livraria")) {
        return new Response(
          JSON.stringify({
            local_results: [
              { title: "Livraria Bertrand", place_id: "bertrand", gps_coordinates: { latitude: 38.7106, longitude: -9.142 }, rating: 4.8, reviews: 3200, type: "Tourist attraction" },
              { title: "Parque X", place_id: "px", gps_coordinates: { latitude: 38.72, longitude: -9.14 }, rating: 4.5, reviews: 200, type: "Park" },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ local_results: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const results = await searchTripPlaces({
      trip,
      query: "Livraria",
      day: 1,
      kind: "attraction",
      fetchImpl: f,
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
    });
    expect(results.map((p) => p.id)).toEqual(["google:bertrand", "p-cat", "google:px"]);
    expect(results.some((p) => p.id === "p-used")).toBe(false);
    expect(results[0].area).toBe("Lisboa");
  });

  it("filtra apenas comida/café/bar quando kind=food e cai no OSM sem chave", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = vi.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            { type: "node", id: 1, lat: 38.7205, lon: -9.14, tags: { name: "Ramen Bar", amenity: "restaurant", cuisine: "ramen" } },
            { type: "node", id: 2, lat: 38.721, lon: -9.14, tags: { name: "Miradouro Bom", tourism: "viewpoint" } },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const results = await searchTripPlaces({
      trip,
      query: "Ramen",
      day: 1,
      kind: "food",
      fetchImpl: f,
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
    });
    expect(results.map((p) => p.name)).toEqual(["Ramen Bar"]);
    expect(results[0].source).toBe("osm");
  });

  it("exclui lugares do catálogo e da busca a mais de 45 km da base", async () => {
    const tripWithFar: Trip = {
      ...trip,
      places: [
        ...trip.places,
        { id: "p-far", name: "Livraria Lello Porto", kind: "sight", latitude: 41.1469, longitude: -8.6148, distanceM: 0, baseId: "lisboa", rating: 4.9, reviews: 9999 },
      ],
    };
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (String(url).includes("serpapi.com")) {
        return new Response(
          JSON.stringify({
            local_results: [
              { title: "Livraria Rio", place_id: "rio", gps_coordinates: { latitude: -22.9068, longitude: -43.1729 }, rating: 5, reviews: 9999, type: "Tourist attraction" },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const results = await searchTripPlaces({
      trip: tripWithFar,
      query: "Livraria",
      day: 1,
      kind: "attraction",
      fetchImpl: f,
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
    });
    expect(results.map((p) => p.id)).toEqual(["p-cat"]);
  });

  it("viagem em inglês repassa locale=en para a busca ao vivo", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ local_results: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    await searchTripPlaces({
      trip: { ...trip, lang: "en" },
      query: "bookstore",
      day: 1,
      kind: "attraction",
      fetchImpl: f,
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
    });
    const serpCall = urls.find((u) => u.includes("serpapi.com"));
    expect(serpCall).toBeDefined();
    expect(new URL(serpCall!).searchParams.get("hl")).toBe("en");
  });
});
