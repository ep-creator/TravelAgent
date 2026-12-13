import { describe, expect, it } from "vitest";
import { dayPoints, tripSubtitle } from "./view";
import type { Trip } from "../schema";

const trip: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: {
    inferred: [],
    destination: { name: "Recife", latitude: -8.05, longitude: -34.88 },
    party: { type: "couple" },
    when: { month: "novembro", days: 4 },
    pacing: "slow",
  },
  climate: null,
  places: [
    { id: "osm:node/1", name: "Paço do Frevo", kind: "museum", latitude: -8.06, longitude: -34.87, distanceM: 0 },
    { id: "osm:node/2", name: "Alto da Sé", kind: "viewpoint", latitude: -8.01, longitude: -34.85, distanceM: 0 },
  ],
  days: [
    {
      n: 1,
      title: "Recife Antigo",
      summary: "",
      items: [
        { slot: "morning", placeId: "osm:node/1", title: "Paço do Frevo", note: "", walkMinFromPrev: null },
        { slot: "afternoon", placeId: null, title: "Tarde livre", note: "", walkMinFromPrev: null },
        { slot: "sunset", placeId: "osm:node/2", title: "Alto da Sé", note: "", walkMinFromPrev: 60 },
        { slot: "evening", placeId: "osm:node/404", title: "Sumiu", note: "", walkMinFromPrev: null },
      ],
    },
  ],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

describe("dayPoints", () => {
  it("numera só as paradas com lugar conhecido, na ordem do dia", () => {
    expect(dayPoints(trip, 1)).toEqual([
      { id: "osm:node/1", name: "Paço do Frevo", latitude: -8.06, longitude: -34.87, label: "1" },
      { id: "osm:node/2", name: "Alto da Sé", latitude: -8.01, longitude: -34.85, label: "2" },
    ]);
    expect(dayPoints(trip, 9)).toEqual([]);
  });
});

describe("tripSubtitle", () => {
  it("descreve a viagem numa frase", () => {
    // o número de dias vem do roteiro montado, não do pedido
    expect(tripSubtitle(trip)).toBe("Para um casal, 1 dia em novembro, sem pressa.");
    expect(tripSubtitle({ ...trip, days: [...trip.days, { ...trip.days[0], n: 2 }] })).toBe("Para um casal, 2 dias em novembro, sem pressa.");
    expect(tripSubtitle({ ...trip, profile: { inferred: [], when: { days: 1 } } })).toBe("1 dia.");
  });

  it("rascunho (sem dias montados): os dias pedidos no perfil; sem eles, só o resto (ou nada)", () => {
    const draft = { ...trip, stage: "frame" as const, days: [] };
    expect(tripSubtitle({ ...draft, profile: { ...trip.profile, when: { days: 3, month: "março" } } })).toBe("Para um casal, 3 dias em março, sem pressa.");
    expect(tripSubtitle({ ...draft, profile: { ...trip.profile, when: { days: 3, month: "March" } } }, "en")).toBe("For a couple, 3 days in March, at a slow pace.");
    expect(tripSubtitle({ ...draft, profile: { inferred: [], party: { type: "couple", size: 2 } } })).toBe("Para um casal.");
    expect(tripSubtitle({ ...draft, stage: "interview", profile: { inferred: [] } })).toBe("");
    expect(tripSubtitle({ ...draft, stage: "interview", profile: { inferred: [] } }, "en")).toBe("");
  });
});
