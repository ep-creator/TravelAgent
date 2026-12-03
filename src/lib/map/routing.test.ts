import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearRoadRouteCache, fetchRoadRoute, type LngLat } from "./routing";

beforeEach(() => {
  clearRoadRouteCache();
});

describe("fetchRoadRoute", () => {
  it("busca rota rodoviária no OSRM, costura trechos sem duplicar vértices e usa cache", async () => {
    const milan: LngLat = [9.19, 45.4642];
    const stMoritz: LngLat = [9.8355, 46.4908];
    const zurich: LngLat = [8.5417, 47.3769];

    const f = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("9.19,45.4642;9.8355,46.4908")) {
        return new Response(
          JSON.stringify({
            code: "Ok",
            routes: [{ geometry: { coordinates: [milan, [9.39, 45.85], [9.62, 46.21], stMoritz] } }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [{ geometry: { coordinates: [stMoritz, [9.2, 46.9], zurich] } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const coords = await fetchRoadRoute([milan, stMoritz, zurich], f);
    expect(coords).toEqual([milan, [9.39, 45.85], [9.62, 46.21], stMoritz, [9.2, 46.9], zurich]);
    expect(f).toHaveBeenCalledTimes(2);

    // segunda chamada usa cache
    const cached = await fetchRoadRoute([milan, stMoritz, zurich], f);
    expect(cached).toEqual(coords);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("trechos acima de 1.200 km permanecem retos sem chamar OSRM; falhas degradam para linha reta", async () => {
    const recife: LngLat = [-34.88, -8.05];
    const lisboa: LngLat = [-9.14, 38.72];
    const f = vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const ocean = await fetchRoadRoute([recife, lisboa], f);
    expect(ocean).toEqual([recife, lisboa]);
    expect(f).not.toHaveBeenCalled();

    const m1: LngLat = [9.19, 45.46];
    const m2: LngLat = [9.83, 46.49];
    const fallback = await fetchRoadRoute([m1, m2], f);
    expect(fallback).toEqual([m1, m2]);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
