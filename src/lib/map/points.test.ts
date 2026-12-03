import { describe, expect, it } from "vitest";
import { boundsOf, partialLine, planPins, routeToGeoJSON, sameRoute, type MapPoint } from "./points";

const pts: MapPoint[] = [
  { id: "a", name: "A", latitude: -8.06, longitude: -34.87, label: "1" },
  { id: "b", name: "B", latitude: -8.01, longitude: -34.85, label: "2" },
  { id: "c", name: "C", latitude: -8.1, longitude: -34.9, label: "3" },
];

describe("routeToGeoJSON", () => {
  it("liga os pontos na ordem com uma linha", () => {
    const fc = routeToGeoJSON(pts);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].geometry).toEqual({
      type: "LineString",
      coordinates: [
        [-34.87, -8.06],
        [-34.85, -8.01],
        [-34.9, -8.1],
      ],
    });
  });

  it("sem linha com menos de 2 pontos", () => {
    expect(routeToGeoJSON(pts.slice(0, 1)).features).toHaveLength(0);
  });

  it("pula os pontos fora do traçado (offRoute)", () => {
    const peek = { id: "p", name: "P", latitude: 0, longitude: 0, offRoute: true };
    const fc = routeToGeoJSON([pts[0], pts[1], peek]);
    expect((fc.features[0].geometry as GeoJSON.LineString).coordinates).toEqual([
      [-34.87, -8.06],
      [-34.85, -8.01],
    ]);
    expect(routeToGeoJSON([pts[0], peek]).features).toHaveLength(0);
  });
});

describe("boundsOf", () => {
  it("cobre todos os pontos", () => {
    expect(boundsOf(pts)).toEqual([
      [-34.9, -8.1],
      [-34.85, -8.01],
    ]);
    expect(boundsOf([])).toBeNull();
  });
});

describe("partialLine", () => {
  const line: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 10],
  ];
  it("corta a linha numa fração do comprimento total", () => {
    expect(partialLine(line, 0)).toEqual([[0, 0]]);
    expect(partialLine(line, 0.25)).toEqual([
      [0, 0],
      [5, 0],
    ]);
    expect(partialLine(line, 0.75)).toEqual([
      [0, 0],
      [10, 0],
      [10, 5],
    ]);
    expect(partialLine(line, 1)).toEqual(line);
  });
});

describe("sameRoute", () => {
  const a = { id: "a", name: "a", latitude: 1, longitude: 2 };
  const b = { id: "b", name: "b", latitude: 3, longitude: 4 };
  it("mesma sequência de coordenadas: não precisa redesenhar", () => {
    expect(sameRoute([[2, 1], [4, 3]], [a, b])).toBe(true);
  });
  it("ordem ou pontos diferentes: redesenha", () => {
    expect(sameRoute([[4, 3], [2, 1]], [a, b])).toBe(false);
    expect(sameRoute([], [a, b])).toBe(false);
  });
  it("um ponto fora do traçado não muda a rota desenhada", () => {
    expect(sameRoute([[2, 1], [4, 3]], [a, b, { id: "p", name: "p", latitude: 9, longitude: 9, offRoute: true }])).toBe(true);
  });
});

describe("planPins", () => {
  it("remove os que saíram, cria os novos e reposiciona os reaproveitados (um pino por id)", () => {
    const stayLisboa = { id: "stay", name: "Hotel Lisboa", latitude: 38.71, longitude: -9.13, label: "H" };
    const stayPorto = { id: "stay", name: "Hotel Porto", latitude: 41.14, longitude: -8.61, label: "H" };
    const p1 = { id: "p1", name: "P1", latitude: 41.15, longitude: -8.62, label: "1" };
    const plan = planPins(new Set(["stay", "old"]), [stayPorto, p1, stayPorto]);
    expect(plan.remove).toEqual(["old"]);
    expect(plan.pins).toEqual([
      { point: stayPorto, index: 0, reuse: true },
      { point: p1, index: 1, reuse: false },
    ]);
    // o reaproveitado leva as coordenadas novas, não as do pino antigo
    expect(plan.pins[0].point.latitude).not.toBe(stayLisboa.latitude);
  });
});
