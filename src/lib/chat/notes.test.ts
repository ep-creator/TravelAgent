import { describe, expect, it } from "vitest";
import { MONTH_NAMES, toolNote } from "./notes";

describe("toolNote", () => {
  it("geocode", () => {
    expect(toolNote("geocode", { ok: true, candidates: [{ id: 1, name: "Recife", admin1: "Pernambuco", country: "Brasil", latitude: 0, longitude: 0 }] })).toBe(
      "Localizei Recife, Pernambuco, Brasil no mapa.",
    );
    expect(
      toolNote("geocode", { ok: true, candidates: [{ id: 2, name: "Tóquio", admin1: "Tóquio", country: "Japão", latitude: 0, longitude: 0 }] }),
    ).toBe("Localizei Tóquio, Japão no mapa.");
    expect(toolNote("geocode", { ok: true, candidates: [] })).toBe("Não achei esse lugar no mapa.");
  });

  it("clima", () => {
    expect(
      toolNote("getClimate", { ok: true, month: 11, avgHighC: 30.4, avgLowC: 22.6, rainyDayShare: 0.2, avgMonthlyRainMm: 40, years: [2023, 2024, 2025], source: "x" }),
    ).toBe("Clima típico de novembro (2023–2025): máximas perto de 30 °C e mínimas de 23 °C; chove em 2 de cada 10 dias.");
    expect(toolNote("getClimate", { ok: false, error: "x" })).toBe("Não consegui consultar o clima agora.");
  });

  it("lugares", () => {
    expect(toolNote("searchPlaces", { ok: true, places: [{}, {}, {}] })).toBe("Marquei 3 lugares reais no mapa (OpenStreetMap).");
    expect(toolNote("searchPlaces", { ok: true, places: [] })).toBe("Não encontrei lugares desse tipo por perto.");
    expect(toolNote("searchPlaces", { ok: false })).toBe("Não consegui buscar lugares agora.");
    expect(toolNote("searchPlaces", { ok: false, error: "OpenStreetMap indisponível (429)." })).toBe("Não consegui buscar lugares: OpenStreetMap indisponível (429).");
  });

  it("sugestões de destino", () => {
    expect(toolNote("suggestDestinations", { ok: true, options: [{}, {}] })).toBe("Ideias de destino pensadas com o modelo mais forte.");
    expect(toolNote("suggestDestinations", { ok: false, error: "x" })).toBe("Não consegui pensar em destinos agora.");
  });

  it("ferramentas sem nota", () => {
    expect(toolNote("updateTravelerProfile", {})).toBeNull();
    expect(toolNote("suggestReplies", {})).toBeNull();
    expect(MONTH_NAMES[0]).toBe("janeiro");
  });
});
