import { describe, expect, it } from "vitest";
import { analyzeDay } from "./insights";
import type { Day, Trip } from "../schema";

const tripBase: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { pacing: "balanced", inferred: [] },
  climate: { ok: true, avgHighC: 22, avgLowC: 14, avgMonthlyRainMm: 80, rainyDayShare: 0.2, month: 5, years: [2020, 2024], source: "Open-Meteo" },
  places: [
    { id: "p1", name: "Parque", kind: "park", latitude: 38.71, longitude: -9.14, distanceM: 0 },
    { id: "p2", name: "Miradouro", kind: "viewpoint", latitude: 38.72, longitude: -9.13, distanceM: 0 },
    { id: "p3", name: "Museu", kind: "museum", latitude: 38.73, longitude: -9.15, distanceM: 0 },
    { id: "m1", name: "Tasca", kind: "food", latitude: 38.72, longitude: -9.13, distanceM: 0 },
  ],
  days: [],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

describe("analyzeDay", () => {
  it("aponta deslocamento longo (>30 min) e exclui dias de deslocamento", () => {
    const day: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 44, role: "anchor" },
        { slot: "evening", placeId: "m1", title: "Tasca", note: "", walkMinFromPrev: 5, role: "meal" },
      ],
    };
    const res = analyzeDay(tripBase, day);
    expect(res.map((r) => r.id)).toEqual(["long-hop"]);
    expect(res[0].detail).toContain("~44 min");

    expect(analyzeDay(tripBase, { ...day, type: "travel" })).toEqual([]);
  });

  it("aponta dia intenso quando soma > 7h ou ritmo slow tem >=4 passeios", () => {
    const heavy: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor", durationMin: 240 },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 10, role: "anchor", durationMin: 200 },
        { slot: "evening", placeId: "m1", title: "Tasca", note: "", walkMinFromPrev: 5, role: "meal" },
      ],
    };
    expect(analyzeDay(tripBase, heavy).map((r) => r.id)).toEqual(["heavy-day"]);

    const slowTrip: Trip = { ...tripBase, profile: { pacing: "slow", inferred: [] } };
    const busySlow: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "A", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "morning", placeId: "p2", title: "B", note: "", walkMinFromPrev: 10, role: "secondary" },
        { slot: "afternoon", placeId: "p3", title: "C", note: "", walkMinFromPrev: 10, role: "anchor" },
        { slot: "sunset", placeId: "p1", title: "D", note: "", walkMinFromPrev: 10, role: "secondary" },
        { slot: "evening", placeId: "m1", title: "Tasca", note: "", walkMinFromPrev: 5, role: "meal" },
      ],
    };
    expect(analyzeDay(slowTrip, busySlow).map((r) => r.id)).toEqual(["heavy-day"]);
  });

  it("aponta risco de chuva, ausência de jantar e limita a no máximo 2 insights", () => {
    const rainyTrip: Trip = {
      ...tripBase,
      climate: { ...tripBase.climate!, rainyDayShare: 0.5 },
    };
    const day: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 45, role: "anchor" },
      ],
    };
    const res = analyzeDay(rainyTrip, day);
    expect(res).toHaveLength(2);
    expect(res.map((r) => r.id)).toEqual(["long-hop", "rain-risk"]);

    const calmRainyDay: Day = {
      ...day,
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 12, role: "anchor" },
      ],
    };
    expect(analyzeDay(rainyTrip, calmRainyDay).map((r) => r.id)).toEqual(["rain-risk", "no-dinner"]);
  });

  it("aponta dia pouco detalhado quando não há paradas no mapa ou só 1 parada sem dica, exceto em dias de deslocamento", () => {
    const emptyDay: Day = {
      n: 3,
      type: "free",
      title: "Dia livre em SF",
      summary: "",
      items: [{ slot: "morning", placeId: null, title: "Manhã livre", note: "", walkMinFromPrev: null, role: "secondary" }],
    };
    const resEmpty = analyzeDay(tripBase, emptyDay);
    expect(resEmpty.map((r) => r.id)).toEqual(["thin-day"]);
    expect(resEmpty[0]).toMatchObject({ title: "Dia pouco detalhado", actionLabel: "Detalhar com IA" });

    const singleNoTip: Day = {
      n: 4,
      type: "normal",
      title: "Passeio curto",
      summary: "",
      items: [{ slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" }],
    };
    expect(analyzeDay(tripBase, singleNoTip).map((r) => r.id)).toEqual(["thin-day"]);

    const singleWithTip: Day = {
      ...singleNoTip,
      items: [{ ...singleNoTip.items[0], tip: "Chegue antes das 9h." }],
    };
    expect(analyzeDay(tripBase, singleWithTip)).toEqual([]);

    expect(analyzeDay(tripBase, { ...emptyDay, type: "travel" })).toEqual([]);
  });
});
