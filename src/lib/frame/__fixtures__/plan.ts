import { MockLanguageModelV4 } from "ai/test";
import type { FramePlan } from "../rules";

/** Plano de 1 base (Lisboa, 4 noites) para uma viagem de 5 dias saindo de Recife. */
export const lisbonPlan: FramePlan = {
  bases: [
    {
      name: "Lisboa",
      latitude: 38.72,
      longitude: -9.14,
      nights: 4,
      why: "capital",
      anchors: ["Alfama"],
      dayTrips: [],
      areas: [{ name: "Baixa", latitude: 38.71, longitude: -9.13, why: "central" }],
    },
  ],
  legs: [
    { from: "Recife", to: "Lisboa", mode: "flight", why: "ida", costPerPerson: { low: 0, high: 0 } },
    { from: "Lisboa", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 0, high: 0 } },
  ],
  car: [{ base: "Lisboa", use: false, why: "metrô" }],
  iata: { from: "REC", to: "LIS" },
  estimates: {
    flightPerPerson: { low: 4000, high: 6000 },
    nightly: { low: 400, high: 600 },
    foodPerDayPerPerson: { low: 100, high: 150 },
    localTransportPerDayPerPerson: { low: 20, high: 40 },
    carPerDay: { low: 200, high: 300 },
  },
};

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** Planejadora simulada que sempre devolve `plan`. */
export const plannerMock = (plan: FramePlan = lisbonPlan) =>
  new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(plan) }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
  });
