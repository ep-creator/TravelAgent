import { describe, expect, it, vi } from "vitest";
import { geocode, kindFromFeatureCode } from "./geocode";

const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("geocode", () => {
  it("monta a URL e devolve candidatos ordenados por população", async () => {
    const fetchMock = json({
      results: [
        { id: 2, name: "Recife", latitude: -8.05, longitude: -34.88, country: "Brasil", country_code: "BR", admin1: "Pernambuco", population: 1500000 },
        { id: 1, name: "Recife", latitude: 10, longitude: 10, country: "Outro", population: 300 },
      ],
    });
    const r = await geocode({ query: "Recife", countryCode: "br" }, fetchMock);

    const url = new URL(String((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(url.searchParams.get("name")).toBe("Recife");
    expect(url.searchParams.get("language")).toBe("pt");
    expect(url.searchParams.get("countryCode")).toBe("BR");

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates[0]).toMatchObject({ name: "Recife", admin1: "Pernambuco", countryCode: "BR", latitude: -8.05 });
    expect(r.candidates).toHaveLength(2);
  });

  it("lida com nenhum resultado", async () => {
    const r = await geocode({ query: "Xyzzyx" }, json({}));
    expect(r).toEqual({ ok: true, candidates: [] });
  });

  it("devolve erro legível quando o serviço falha", async () => {
    expect(await geocode({ query: "Recife" }, json({}, 503))).toEqual({ ok: false, error: "Serviço de mapas respondeu 503." });
    const boom = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect((await geocode({ query: "Recife" }, boom)).ok).toBe(false);
  });

  it("rejeita resposta com formato inesperado", async () => {
    const r = await geocode({ query: "Recife" }, json({ results: [{ id: "x" }] }));
    expect(r.ok).toBe(false);
  });
});

describe("kindFromFeatureCode", () => {
  it("separa país, região e cidade pelos códigos do GeoNames", () => {
    expect(kindFromFeatureCode("PCLI")).toBe("country");
    expect(kindFromFeatureCode("PCLD")).toBe("country");
    expect(kindFromFeatureCode("ADM1")).toBe("region");
    expect(kindFromFeatureCode("ISLS")).toBe("region");
    expect(kindFromFeatureCode("MTS")).toBe("region");
    expect(kindFromFeatureCode("PPLC")).toBe("city");
    expect(kindFromFeatureCode(undefined)).toBe("city");
  });

  it("o candidato do geocode traz o tipo", async () => {
    const fetchMock = (async () =>
      new Response(JSON.stringify({ results: [{ id: 1, name: "Japão", latitude: 35.68, longitude: 139.75, country: "Japão", feature_code: "PCLI" }] }))) as unknown as typeof fetch;
    const r = await geocode({ query: "Japão" }, fetchMock);
    expect(r.ok && r.candidates[0].kind).toBe("country");
  });

  it("quando Open-Meteo devolve apenas vilas pequenas para uma região (ex.: Califórnia), consulta Nominatim e prioriza o estado", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("open-meteo.com")) {
        return new Response(
          JSON.stringify({
            results: [{ id: 1, name: "California", latitude: 38.3, longitude: -76.5, admin1: "Maryland", country: "EUA", country_code: "US", population: 11857, feature_code: "PPL" }],
          }),
        );
      }
      return new Response(
        JSON.stringify([
          { place_id: 99, name: "Califórnia", lat: "36.701", lon: "-118.756", addresstype: "state", address: { country: "Estados Unidos da América", country_code: "us" } },
        ]),
      );
    }) as unknown as typeof fetch;

    const r = await geocode({ query: "Califórnia" }, fetchMock);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates[0]).toMatchObject({ name: "Califórnia", kind: "region", countryCode: "US" });
  });

  it("classifica mountain_range (em addresstype ou type) do Nominatim como region", async () => {
    const byAddresstype = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("open-meteo.com")) return new Response(JSON.stringify({}));
      return new Response(
        JSON.stringify([
          { place_id: 10, name: "Alpes Suíços", lat: "46.66", lon: "8.74", addresstype: "mountain_range", address: { country: "Suíça", country_code: "ch" } },
        ]),
      );
    }) as unknown as typeof fetch;
    const r1 = await geocode({ query: "Alpes Suíços" }, byAddresstype);
    expect(r1.ok && r1.candidates[0].kind).toBe("region");

    const byType = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("open-meteo.com")) return new Response(JSON.stringify({}));
      return new Response(
        JSON.stringify([
          { place_id: 11, name: "Alpes Suíços", lat: "46.66", lon: "8.74", type: "mountain_range", address: { country: "Suíça", country_code: "ch" } },
        ]),
      );
    }) as unknown as typeof fetch;
    const r2 = await geocode({ query: "Alpes Suíços" }, byType);
    expect(r2.ok && r2.candidates[0].kind).toBe("region");
  });
});
