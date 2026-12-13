import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { applySwap, suggestSwaps, SwapError } from "./swap";
import type { Trip } from "../schema";
import type { Place } from "@/lib/tools/places";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const P = (id: number, name: string, kind: Place["kind"], lat: number, lng: number): Place => ({
  id: `osm:node/${id}`,
  name,
  kind,
  latitude: lat,
  longitude: lng,
  distanceM: 0,
});

const museum = P(1, "Paço do Frevo", "museum", -8.063, -34.871);
const lunch = P(3, "Restaurante Leite", "food", -8.064, -34.872);
const cafe = P(4, "Café Castro", "cafe", -8.0632, -34.8712);
const other = P(5, "Outro Restaurante", "food", -8.065, -34.873);

const trip: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: {
    inferred: [],
    destination: { name: "Recife", latitude: -8.0539, longitude: -34.8811 },
  },
  climate: null,
  places: [museum, lunch, cafe, other],
  days: [
    {
      n: 1,
      title: "Recife Antigo",
      summary: "",
      items: [
        { slot: "morning", placeId: museum.id, title: museum.name, note: "", walkMinFromPrev: null },
        { slot: "lunch", placeId: lunch.id, title: lunch.name, note: "", walkMinFromPrev: 2, price: { low: 80, high: 150 } },
      ],
    },
  ],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

const emptyOverpass = vi.fn(async () => new Response(JSON.stringify({ elements: [] }))) as unknown as typeof fetch;

const modelReturning = (options: unknown) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify({ options }) }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    },
  });

describe("suggestSwaps", () => {
  it("só aceita lugares reais, diferentes do atual e sem repetir", async () => {
    const r = await suggestSwaps({
      trip,
      day: 1,
      index: 1,
      request: "algo mais barato",
      model: modelReturning([
        { placeId: "osm:node/999", why: "inventado" },
        { placeId: lunch.id, why: "é o mesmo" },
        { placeId: cafe.id, why: "café simples ao lado do museu" },
        { placeId: cafe.id, why: "repetido" },
      ]),
      fetchImpl: emptyOverpass,
    });
    expect(r.options).toEqual([{ place: cafe, why: "café simples ao lado do museu" }]);
  });

  it("aceita código curto C1 do modelo na troca de atividade", async () => {
    const r = await suggestSwaps({
      trip,
      day: 1,
      index: 1,
      request: "um café",
      model: modelReturning([{ placeId: "C1", why: "café ao lado", tip: "Chegue antes das 10h.", durationMin: 45 }]),
      fetchImpl: emptyOverpass,
    });
    expect(r.options[0]).toMatchObject({ place: cafe, why: "café ao lado", tip: "Chegue antes das 10h.", durationMin: 45 });
  });

  it("sem opção válida do modelo, oferece os lugares mais próximos", async () => {
    const r = await suggestSwaps({ trip, day: 1, index: 1, request: "", model: modelReturning([]), fetchImpl: emptyOverpass });
    expect(r.options.map((o) => o.place.id)).toEqual([cafe.id, other.id]);
    expect(r.options[0].why).toMatch(/perto/i);
  });

  it("recusa dia ou posição inexistente", async () => {
    await expect(
      suggestSwaps({ trip, day: 2, index: 0, request: "", model: modelReturning([]), fetchImpl: emptyOverpass }),
    ).rejects.toBeInstanceOf(SwapError);
  });
});

describe("applySwap", () => {
  it("troca o item, guarda o lugar e recalcula a caminhada", () => {
    const far = P(9, "Restaurante Longe", "food", -8.09, -34.9);
    const next = applySwap(trip, 1, 1, far, "Mais tranquilo.");
    const item = next.days[0].items[1];
    expect(item).toMatchObject({ placeId: far.id, title: far.name, note: "Mais tranquilo." });
    expect(item.walkMinFromPrev).toBeGreaterThan(30);
    // o preço estimado era do lugar antigo: não passa para o novo
    expect(item.price).toBeNull();
    expect(next.places.some((p) => p.id === far.id)).toBe(true);
    // não muda a viagem original
    expect(trip.days[0].items[1].placeId).toBe(lunch.id);
  });

  it("recusa posição inexistente", () => {
    expect(() => applySwap(trip, 1, 5, cafe, "")).toThrow(SwapError);
  });
});

describe("trocas com papéis (roteiro com esqueleto)", () => {
  const frame = exampleFrame();
  const L = (id: number, name: string, kind: Place["kind"], lat: number, lng: number, area: string) => ({ ...P(id, name, kind, lat, lng), area });
  const castelo = L(20, "Castelo", "sight", 38.7139, -9.1335, "Lisboa");
  const mosteiro = L(21, "Mosteiro", "museum", 38.6979, -9.2068, "Lisboa");
  const lello = L(22, "Livraria Lello", "sight", 41.1469, -8.6149, "Porto");
  const tasca = L(30, "Tasca", "food", 38.7145, -9.1335, "Lisboa");
  const tasca2 = L(31, "Tasca Dois", "food", 38.7155, -9.1335, "Lisboa");
  const longe = L(32, "Longe", "food", 38.73, -9.1335, "Lisboa");
  const comFrame: Trip = {
    ...trip,
    frame,
    places: [castelo, mosteiro, lello, tasca, tasca2, longe],
    days: [
      {
        n: 2,
        type: "normal",
        base: "lisboa",
        title: "Lisboa",
        summary: "",
        items: [
          { slot: "morning", placeId: null, title: "Café da manhã no hotel", note: "", walkMinFromPrev: null, role: "meal" },
          { slot: "morning", placeId: castelo.id, title: castelo.name, note: "", walkMinFromPrev: null, role: "anchor" },
          { slot: "lunch", placeId: tasca.id, title: tasca.name, note: "", walkMinFromPrev: 1, role: "meal", near: 1 },
        ],
      },
    ],
  };

  it("âncora: só atrações da mesma base, sem comida", async () => {
    const r = await suggestSwaps({
      trip: comFrame,
      day: 2,
      index: 1,
      request: "",
      model: modelReturning([{ placeId: lello.id, why: "outra base" }, { placeId: tasca2.id, why: "comida" }]),
      fetchImpl: emptyOverpass,
    });
    expect(r.options.map((o) => o.place.id)).toEqual([mosteiro.id]);
  });

  it("refeição: comida a até 800 m da âncora near", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ elements: [] })));
    const r = await suggestSwaps({ trip: comFrame, day: 2, index: 2, request: "", model: modelReturning([]), fetchImpl: f as unknown as typeof fetch });
    expect(r.options.map((o) => o.place.id)).toEqual([tasca2.id]);
    expect(decodeURIComponent(String((f.mock.calls[0] as unknown[])[1] && ((f.mock.calls[0] as unknown[])[1] as RequestInit).body))).toContain(
      `around:800,${castelo.latitude},${castelo.longitude}`,
    );
  });

  it("applySwap mantém o papel e o near", () => {
    const next = applySwap(comFrame, 2, 2, tasca2, "Mais simples.");
    expect(next.days[0].items[2]).toMatchObject({ placeId: tasca2.id, role: "meal", near: 1 });
  });

  it("trocar a âncora: refeição perto dela a mais de 800 m da nova vira 'Livre perto de <nova>'", () => {
    const next = applySwap(comFrame, 2, 1, mosteiro, "Outro lado da cidade.");
    expect(next.days[0].items[2]).toMatchObject({ placeId: null, title: "Livre perto de Mosteiro", role: "meal", near: 1 });
    // âncora nova perto: a refeição fica
    const pertinho = { ...L(23, "Sé", "sight", 38.7142, -9.134, "Lisboa"), baseId: "lisboa" };
    expect(applySwap(comFrame, 2, 1, pertinho, "Ao lado.").days[0].items[2].placeId).toBe(tasca.id);
  });

  it("o café no hotel não se troca", async () => {
    await expect(
      suggestSwaps({ trip: comFrame, day: 2, index: 0, request: "", model: modelReturning([]), fetchImpl: emptyOverpass }),
    ).rejects.toThrow("O café da manhã é no hotel.");
    expect(() => applySwap(comFrame, 2, 0, tasca2, "")).toThrow(SwapError);
  });

  it("bases com o mesmo nome: a troca usa o baseId", async () => {
    const outra = { ...L(24, "Museu da Outra Lisboa", "museum", 38.7, -9.15, "Lisboa"), baseId: "lisboa-2" };
    const t: Trip = {
      ...comFrame,
      places: comFrame.places.map((p) => (p.area === "Lisboa" ? { ...p, baseId: "lisboa" } : p)).concat(outra),
    };
    const r = await suggestSwaps({ trip: t, day: 2, index: 1, request: "", model: modelReturning([]), fetchImpl: emptyOverpass });
    expect(r.options.map((o) => o.place.id)).toEqual([mosteiro.id]);
  });

  it("applySwap limpa dica e duração antigas quando não vêm novas e aplica as novas quando informadas", () => {
    const comMeta: Trip = {
      ...trip,
      days: [
        {
          ...trip.days[0],
          items: [
            { ...trip.days[0].items[0], tip: "Dica antiga", durationMin: 120 },
            trip.days[0].items[1],
          ],
        },
      ],
    };
    const cleared = applySwap(comMeta, 1, 0, other, "Novo lugar.");
    expect(cleared.days[0].items[0].tip).toBeUndefined();
    expect(cleared.days[0].items[0].durationMin).toBeUndefined();

    const withNew = applySwap(comMeta, 1, 0, other, "Novo lugar.", { tip: "Chegue cedo", durationMin: 60 });
    expect(withNew.days[0].items[0]).toMatchObject({ tip: "Chegue cedo", durationMin: 60 });
  });
});

describe("suggestSwaps e o idioma da viagem", () => {
  it("viagem em inglês: prompt e motivo de reserva em inglês", async () => {
    const m = modelReturning([]);
    const r = await suggestSwaps({ trip: { ...trip, lang: "en" }, day: 1, index: 1, request: "", model: m, fetchImpl: emptyOverpass });
    const p = JSON.stringify(m.doGenerateCalls[0].prompt);
    expect(p).toContain("The traveler wants to swap");
    expect(r.options[0]?.why ?? "").toMatch(/^Close to /);
  });
  it("viagem sem lang: prompt em português", async () => {
    const m = modelReturning([]);
    await suggestSwaps({ trip, day: 1, index: 1, request: "", model: m, fetchImpl: emptyOverpass });
    expect(JSON.stringify(m.doGenerateCalls[0].prompt)).toContain("O viajante quer trocar");
  });
  it("o prompt leva o perfil sem os fatos do viajante", async () => {
    const m = modelReturning([]);
    const withFacts: Trip = { ...trip, profile: { ...trip.profile, facts: [{ id: "f1", text: "Passaporte italiano SEGREDO", at: "2026-12-01T00:00:00.000Z" }] } };
    await suggestSwaps({ trip: withFacts, day: 1, index: 1, request: "", model: m, fetchImpl: emptyOverpass });
    const p = JSON.stringify(m.doGenerateCalls[0].prompt);
    expect(p).toContain("Recife");
    expect(p).not.toContain("SEGREDO");
    expect(p).not.toContain("facts");
  });
  it("viagem em inglês sem destino lança erro em inglês", async () => {
    const noDest: Trip = {
      ...trip,
      lang: "en",
      profile: { inferred: [] },
      frame: undefined,
      days: [{ n: 1, title: "Day 1", summary: "", items: [{ slot: "lunch", placeId: null, title: "Free lunch", note: "", walkMinFromPrev: null, role: "meal" }] }],
    };
    await expect(suggestSwaps({ trip: noDest, day: 1, index: 0, request: "", model: modelReturning([]), fetchImpl: emptyOverpass })).rejects.toThrow(
      "The trip has no destination set.",
    );
  });
});
