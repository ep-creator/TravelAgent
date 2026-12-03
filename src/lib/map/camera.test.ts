import { describe, expect, it } from "vitest";
import { cameraMove } from "./camera";
import type { MapView } from "./view";

type Panel = Extract<MapView, { mode: "panel" }>;
const rec = { name: "Recife", latitude: -8.05, longitude: -34.88 };
const p = (id: string, lat: number) => ({ id, name: id, latitude: lat, longitude: -34.88 });
const dia1 = [p("a", -8.06), p("b", -8.05), p("c", -8.04)];
const dia2 = [p("d", -8.01), p("e", -8.0)];
const base: Panel = { mode: "panel", slot: "trip-map", focus: rec, points: dia1, route: true };

describe("cameraMove", () => {
  it("mergulha quando o foco é novo", () => {
    expect(cameraMove(null, base, true)).toBe("dive");
    expect(cameraMove({ ...base, focus: undefined }, base, false)).toBe("dive");
    expect(cameraMove(base, { ...base, focus: { ...rec, latitude: -8.1 } }, false)).toBe("dive");
  });
  it("aproxima na atividade clicada", () => {
    expect(cameraMove(base, { ...base, zoomTo: "b" }, false)).toBe("zoomTo");
  });
  it("ignora zoomTo de um ponto que não está no dia", () => {
    expect(cameraMove(base, { ...base, zoomTo: "zz" }, false)).not.toBe("zoomTo");
  });
  it("volta ao dia inteiro ao tirar o zoom", () => {
    expect(cameraMove({ ...base, zoomTo: "b" }, base, false)).toBe("fit");
  });
  it("enquadra o dia novo ao trocar de dia", () => {
    expect(cameraMove(base, { ...base, points: dia2 }, false)).toBe("fit");
  });
  it("centraliza no lugar sob o mouse", () => {
    expect(cameraMove(base, { ...base, activeId: "a" }, false)).toBe("center");
  });
  it("passar o mouse com o zoom ativo não refaz o voo", () => {
    expect(cameraMove({ ...base, zoomTo: "b" }, { ...base, zoomTo: "b", activeId: "a" }, false)).toBe("none");
  });
  it("não mexe quando nada mudou", () => {
    expect(cameraMove(base, { ...base }, false)).toBe("none");
  });
  it("em view3d aproxima em órbita ao passar o mouse e volta ao enquadramento 3D ao sair", () => {
    const base3d: Panel = { ...base, view3d: true };
    expect(cameraMove(base3d, { ...base3d, activeId: "a" }, false)).toBe("orbit");
    expect(cameraMove({ ...base3d, activeId: "a" }, { ...base3d, activeId: "a" }, false)).toBe("none");
    expect(cameraMove({ ...base3d, activeId: "a" }, base3d, false)).toBe("fit");
  });
});
