import type { TravelerProfile } from "@/lib/profile";
import type { Stay } from "@/lib/sources/stays";
import { frameBudget } from "../budget";
import type { TripFrame } from "../schema";

const mkStay = (
  name: string,
  nightly: { low: number; high: number },
): Stay => ({
  name,
  nightly,
  amenities: ["wifi"],
  breakfast: true,
  source: "google",
});

export const exampleProfile = { inferred: [] } as TravelerProfile;

/** Frame de exemplo: Recife → Lisboa (3 noites) → Porto (2 noites) → Recife, 2 adultos, hotel escolhido com café em cada base. */
export function exampleFrame(): TripFrame {
  const frame: TripFrame = {
    version: 1,
    status: "draft",
    currency: "BRL",
    people: { adults: 2, children: 0, childrenAges: [] },
    dates: { start: "2026-11-10", end: "2026-11-15", example: false },
    iata: { from: "REC", to: "LIS" },
    bases: [
      {
        id: "lisboa",
        name: "Lisboa",
        latitude: 38.72,
        longitude: -9.14,
        nights: 3,
        why: "capital",
        anchors: ["Alfama", "Belém"],
        dayTrips: [],
        chosenArea: 0,
        chosenStay: 0,
        areas: [
          {
            name: "Baixa",
            latitude: 38.71,
            longitude: -9.13,
            why: "central",
            stays: [mkStay("Hotel Baixa Sol", { low: 500, high: 700 })],
          },
        ],
      },
      {
        id: "porto",
        name: "Porto",
        latitude: 41.15,
        longitude: -8.61,
        nights: 2,
        why: "norte",
        anchors: ["Ribeira", "Livraria Lello"],
        dayTrips: [],
        chosenArea: 0,
        chosenStay: 0,
        areas: [
          {
            name: "Ribeira",
            latitude: 41.14,
            longitude: -8.61,
            why: "rio",
            stays: [mkStay("Pousada da Ribeira", { low: 380, high: 520 })],
          },
        ],
      },
    ],
    legs: [
      { from: "Recife", to: "Lisboa", mode: "flight", source: "estimate" },
      {
        from: "Lisboa",
        to: "Porto",
        mode: "train",
        durationMin: 180,
        costPerPerson: { low: 200, high: 300 },
        source: "estimate",
      },
      { from: "Porto", to: "Recife", mode: "flight", source: "estimate" },
    ],
    flights: {
      options: [
        {
          label: "best",
          price: { low: 10000, high: 10000 },
          airlines: ["TAP"],
          stops: 0,
          durationMin: 540,
          source: "google",
        },
      ],
      chosen: 0,
      searchUrl: "https://example.com/flights",
      source: "google",
    },
    car: {
      perBase: {
        lisboa: { use: false, why: "" },
        porto: { use: false, why: "" },
      },
    },
    estimates: {
      foodPerDayPerPerson: { low: 100, high: 150 },
      localTransportPerDayPerPerson: { low: 20, high: 40 },
      carPerDay: { low: 200, high: 300 },
      nightly: { low: 400, high: 600 },
    },
    budget: { lines: [], total: { low: 0, high: 0 } },
    notes: [],
  };
  return { ...frame, budget: frameBudget(frame, exampleProfile) };
}
