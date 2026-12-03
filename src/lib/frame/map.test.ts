import { describe, expect, it } from "vitest";
import { exampleFrame } from "./__fixtures__/frame";
import { areaPeek, frameMapView, keepsPeek, stayPeek } from "./map";
import type { TripFrame } from "./schema";

/** O frame de exemplo (Lisboa, Porto) com uma terceira base em Sintra. */
function threeBases(): TripFrame {
  const f = exampleFrame();
  return {
    ...f,
    bases: [...f.bases, { ...f.bases[0], id: "sintra", name: "Sintra", latitude: 38.8, longitude: -9.39, nights: 1 }],
  };
}

describe("frameMapView", () => {
  it("3 bases → 3 pontos numerados na ordem, com a rota", () => {
    const v = frameMapView(threeBases(), "chat-map");
    expect(v.mode).toBe("panel");
    if (v.mode !== "panel") return;
    expect(v.slot).toBe("chat-map");
    expect(v.route).toBe(true);
    expect(v.routeMode).toBe("road");
    expect(v.zoomTo).toBeUndefined();
    expect(v.points).toEqual([
      { id: "lisboa", name: "Lisboa", latitude: 38.72, longitude: -9.14, label: "1" },
      { id: "porto", name: "Porto", latitude: 41.15, longitude: -8.61, label: "2" },
      { id: "sintra", name: "Sintra", latitude: 38.8, longitude: -9.39, label: "3" },
    ]);
  });

  it("com peek → 4 pontos, zoomTo no peek e o peek fora do traçado", () => {
    const peek = { id: "lisboa:Baixa", name: "Baixa", latitude: 38.71, longitude: -9.13 };
    const v = frameMapView(threeBases(), "chat-map", peek);
    if (v.mode !== "panel") throw new Error("modo");
    expect(v.points).toHaveLength(4);
    expect(v.points?.slice(0, 3).map((p) => p.id)).toEqual(["lisboa", "porto", "sintra"]);
    expect(v.points?.[3]).toEqual({ ...peek, offRoute: true });
    expect(v.zoomTo).toBe(peek.id);
    expect(v.route).toBe(true);
  });
});

describe("peek de bairro e hotel", () => {
  const f = exampleFrame();
  const base = f.bases[0];
  const area = base.areas[0];

  it("bairro → as coordenadas do bairro", () => {
    expect(areaPeek(base, area)).toEqual({ id: "lisboa:Baixa", name: "Baixa", latitude: 38.71, longitude: -9.13 });
  });

  it("hotel com coordenadas → as do hotel", () => {
    const stay = { ...area.stays[0], latitude: 38.712, longitude: -9.139 };
    expect(stayPeek(base, area, stay)).toEqual({ id: "lisboa:Baixa:Hotel Baixa Sol", name: "Hotel Baixa Sol", latitude: 38.712, longitude: -9.139 });
  });

  it("hotel sem coordenadas → as do bairro", () => {
    const stay = { ...area.stays[0], latitude: undefined, longitude: undefined };
    expect(stayPeek(base, area, stay)).toEqual({ id: "lisboa:Baixa:Hotel Baixa Sol", name: "Hotel Baixa Sol", latitude: 38.71, longitude: -9.13 });
  });

  it("hotel só com latitude → as do bairro (não mistura)", () => {
    const stay = { ...area.stays[0], latitude: 1, longitude: undefined };
    expect(stayPeek(base, area, stay)).toMatchObject({ latitude: 38.71, longitude: -9.13 });
  });
});

describe("keepsPeek (blur dentro do mesmo bairro)", () => {
  const inside = { id: "dentro" };
  const block = { contains: (n: unknown) => n === inside };
  it("o foco foi para outro botão do mesmo bairro → mantém o peek", () => {
    expect(keepsPeek(block, inside)).toBe(true);
  });
  it("o foco saiu do bairro, ou saiu da página → limpa", () => {
    expect(keepsPeek(block, { id: "fora" })).toBe(false);
    expect(keepsPeek(block, null)).toBe(false);
    expect(keepsPeek(null, inside)).toBe(false);
  });
});
