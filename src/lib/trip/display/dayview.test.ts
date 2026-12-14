import { describe, expect, it } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { TripFrame } from "@/lib/frame/schema";
import { dayHeader, dayMapPoints, dayMobilitySummary, legGuidance, mealNote } from "./dayview";
import type { Day, Trip } from "../schema";
import { dayPoints } from "./view";

/** Frame com uma segunda base, Quioto, cujo hotel escolhido é o "Hotel X" (com coordenadas). */
function frameWithKyoto(stay: { latitude?: number; longitude?: number } = { latitude: 35.0, longitude: 135.77 }): TripFrame {
  const f = exampleFrame();
  return {
    ...f,
    bases: [
      ...f.bases,
      {
        id: "quioto",
        name: "Quioto",
        latitude: 35.01,
        longitude: 135.76,
        nights: 2,
        why: "templos",
        anchors: [],
        dayTrips: ["Nara"],
        chosenArea: 1,
        chosenStay: 0,
        areas: [
          { name: "Gion", latitude: 35.0, longitude: 135.77, why: "", stays: [] },
          {
            name: "Higashiyama",
            latitude: 35.0,
            longitude: 135.78,
            why: "",
            stays: [{ name: "Hotel X", ...stay, amenities: [], source: "google" }],
          },
        ],
      },
    ],
  };
}

const day: Day = {
  n: 1,
  type: "daytrip",
  base: "quioto",
  title: "Nara",
  summary: "",
  items: [
    { slot: "morning", placeId: "p1", title: "Tōdai-ji", note: "", walkMinFromPrev: null, role: "anchor" },
    { slot: "lunch", placeId: "p2", title: "Restaurante", note: "", walkMinFromPrev: 5, role: "meal", near: 0 },
  ],
};

const trip: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { inferred: [] },
  climate: null,
  places: [
    { id: "p1", name: "Tōdai-ji", kind: "sight", latitude: 34.69, longitude: 135.84, distanceM: 0 },
    { id: "p2", name: "Restaurante", kind: "food", latitude: 34.68, longitude: 135.83, distanceM: 0 },
  ],
  days: [day],
  overview: { why: "", neighborhoods: [], checklist: [] },
  frame: frameWithKyoto(),
};

describe("dayHeader", () => {
  it("dá a base, o hotel escolhido e o selo do tipo do dia", () => {
    expect(dayHeader(trip, day)).toEqual({ base: "Quioto", stay: "Hotel X", badge: "Bate-volta" });
  });

  it("selo por tipo; dia normal (ou sem tipo) não tem selo", () => {
    expect(dayHeader(trip, { ...day, type: "travel" }).badge).toBe("Deslocamento");
    expect(dayHeader(trip, { ...day, type: "free" }).badge).toBe("Livre");
    expect(dayHeader(trip, { ...day, type: "normal" })).toEqual({ base: "Quioto", stay: "Hotel X" });
    expect(dayHeader(trip, { ...day, type: undefined }).badge).toBeUndefined();
  });

  it("base sem hotel escolhido: só a base", () => {
    const f = frameWithKyoto();
    f.bases[2] = { ...f.bases[2], chosenStay: null };
    expect(dayHeader({ ...trip, frame: f }, { ...day, type: "normal" })).toEqual({ base: "Quioto" });
  });

  it("viagem sem frame → {}", () => {
    expect(dayHeader({ ...trip, frame: undefined }, day)).toEqual({});
  });
});

describe("dayMapPoints", () => {
  it("o hotel escolhido é o primeiro e o último ponto, com id stay", () => {
    const pts = dayMapPoints(trip, day);
    expect(pts[0]).toMatchObject({ id: "stay", name: "Hotel X", latitude: 35.0, longitude: 135.77 });
    expect(pts.at(-1)).toMatchObject({ id: "stay", name: "Hotel X" });
    expect(pts.slice(1, -1)).toEqual(dayPoints(trip, day.n));
  });

  it("hotel sem coordenadas → igual a hoje", () => {
    const t = { ...trip, frame: frameWithKyoto({}) };
    expect(dayMapPoints(t, day)).toEqual(dayPoints(t, day.n));
  });

  it("viagem sem frame → igual a hoje", () => {
    const t = { ...trip, frame: undefined };
    expect(dayMapPoints(t, day)).toEqual(dayPoints(t, day.n));
  });
});

describe("mealNote", () => {
  const items: Day["items"] = [
    { slot: "morning", placeId: "p1", title: "Tōdai-ji", note: "", walkMinFromPrev: null, role: "anchor" },
    { slot: "lunch", placeId: "p2", title: "Restaurante", note: "", walkMinFromPrev: 5, role: "meal", near: 0 },
    { slot: "afternoon", placeId: null, title: "Parque", note: "", walkMinFromPrev: null, role: "secondary" },
    { slot: "evening", placeId: null, title: "Jantar livre", note: "", walkMinFromPrev: null, role: "meal", near: 0 },
    { slot: "morning", placeId: null, title: "Café da manhã no hotel", note: "", walkMinFromPrev: null, role: "meal" },
  ];
  const d: Day = { ...day, items };

  it("refeição logo depois da sua âncora: nada a dizer", () => {
    expect(mealNote(d, 1)).toBeNull();
  });
  it("refeição longe da âncora near: diz perto de qual", () => {
    expect(mealNote(d, 3)).toBe("perto de Tōdai-ji");
  });
  it("item que não é refeição, refeição sem near ou near inválido: null", () => {
    expect(mealNote(d, 0)).toBeNull();
    expect(mealNote(d, 4)).toBeNull();
    expect(mealNote({ ...d, items: [{ ...items[3], near: 9 }] }, 0)).toBeNull();
    expect(mealNote(d, 99)).toBeNull();
  });
});

describe("legGuidance e dayMobilitySummary", () => {
  it("diferencia trechos caminháveis (<=22 min) de transporte público/táxi (>22 min)", () => {
    expect(legGuidance(12)).toEqual({ mode: "walk", walkMin: 12, label: "~12 min a pé da parada anterior" });
    const far = legGuidance(48);
    expect(far.mode).toBe("transit");
    expect(far.transitMin).toBe(15);
    expect(far.label).toBe("~15 min de transporte (~48 min a pé)");
  });

  it("caminhada e transporte de uma hora ou mais saem em horas", () => {
    expect(legGuidance(75).label).toBe("~23 min de transporte (~1 h 15 a pé)");
    expect(legGuidance(200, "en").label).toBe("~1 h 03 by transit (~3 h 20 walk)");
    const long = { ...day, items: Array.from({ length: 4 }, () => ({ ...day.items[0], walkMinFromPrev: 20 })) };
    expect(dayMobilitySummary(long)).toBe("Cerca de 1 h 20 a pé entre as paradas");
    expect(dayMobilitySummary(long, "en")).toBe("About 1 h 20 walking between stops");
  });

  it("resume a mobilidade do dia conforme os deslocamentos", () => {
    expect(dayMobilitySummary({ ...day, items: [{ ...day.items[0], walkMinFromPrev: null }] })).toBe("Paradas próximas");
    expect(dayMobilitySummary(day)).toBe("Cerca de 5 min a pé entre as paradas");
    expect(
      dayMobilitySummary({
        ...day,
        items: [
          { ...day.items[0], walkMinFromPrev: 10 },
          { ...day.items[1], walkMinFromPrev: 35 },
        ],
      }),
    ).toBe("Cerca de 10 min a pé · 1 trecho de transporte");
    expect(dayMobilitySummary({ ...day, items: [{ ...day.items[1], walkMinFromPrev: 40 }] })).toBe("1 deslocamento de transporte entre as paradas");
  });
});
