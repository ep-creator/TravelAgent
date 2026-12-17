import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { Place } from "@/lib/tools/places";
import { RefineError, refineTrip } from "./refine";
import type { Trip } from "../schema";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const P = (id: string, name: string, kind: Place["kind"], lat: number, lng: number, baseId = "lisboa"): Place => ({
  id,
  name,
  kind,
  latitude: lat,
  longitude: lng,
  distanceM: 0,
  area: baseId === "lisboa" ? "Lisboa" : "Porto",
  baseId,
});

const castelo = P("osm:node/1", "Castelo", "sight", 38.7139, -9.1335);
const miradouro = P("osm:node/2", "Miradouro da Graça", "viewpoint", 38.7165, -9.131);
const ribeira = P("osm:node/3", "Ribeira", "sight", 41.1406, -8.613);

const baseTrip = (): Trip => ({
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: {
    inferred: [],
    destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14 },
    interests: ["arquitetura"],
  },
  climate: null,
  places: [castelo, miradouro, ribeira],
  days: [
    {
      n: 1,
      type: "normal",
      base: "lisboa",
      title: "Dia 1",
      summary: "Chegada",
      items: [{ slot: "morning", placeId: castelo.id, title: "Castelo", note: "Clássico", walkMinFromPrev: null, role: "anchor" }],
    },
    {
      n: 2,
      type: "normal",
      base: "lisboa",
      title: "Dia 2",
      summary: "Colinas",
      items: [{ slot: "afternoon", placeId: miradouro.id, title: "Miradouro da Graça", note: "Vista", walkMinFromPrev: null, role: "anchor" }],
    },
  ],
  overview: { why: "Lógica", neighborhoods: [], checklist: [] },
  frame: exampleFrame(),
});

const overpassReturning = (places: { id: number; name: string; tags: Record<string, string>; lat: number; lon: number }[]) =>
  vi.fn(async () =>
    new Response(
      JSON.stringify({
        elements: places.map((p) => ({ type: "node", id: p.id, lat: p.lat, lon: p.lon, tags: { name: p.name, ...p.tags } })),
      }),
    ),
  ) as unknown as typeof fetch;

const modelReturning = (payload: unknown) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    },
  });

describe("refineTrip", () => {
  it("refina apenas o dia pedido, incorpora lugar novo descoberto, filtra id inventado e mantém os outros dias intactos", async () => {
    const fetchImpl = overpassReturning([
      { id: 77, name: "Tasca do Bairro", tags: { amenity: "restaurant", cuisine: "portuguese" }, lat: 38.7168, lon: -9.1315 },
    ]);
    const model = modelReturning({
      summary: "Troquei a tarde por pôr do sol no miradouro com jantar português logo ao lado.",
      days: [
        {
          n: 2,
          type: "normal",
          title: "Graça ao entardecer",
          summary: "Miradouro e tasca no alto da colina",
          items: [
            {
              slot: "sunset",
              placeId: miradouro.id,
              title: "Miradouro da Graça",
              note: "Luz dourada sobre o Tejo.",
              role: "anchor",
              durationMin: 60,
              tip: "Chegue 30 min antes do pôr do sol.",
              price: null,
            },
            {
              slot: "evening",
              placeId: "osm:node/77",
              title: "Tasca do Bairro",
              note: "Jantar descontraído a poucos passos.",
              role: "meal",
              durationMin: 90,
              tip: "Peça os petiscos do dia.",
              price: null,
            },
            {
              slot: "morning",
              placeId: "osm:node/99999",
              title: "Lugar Inventado",
              note: "Não existe",
              role: "secondary",
              durationMin: null,
              tip: null,
              price: null,
            },
          ],
        },
      ],
    });

    const t = baseTrip();
    const res = await refineTrip({
      trip: t,
      request: { scope: "day", day: 2, instruction: "Quero pôr do sol e jantar português perto" },
      model,
      fetchImpl,
    });

    expect(res.summary).toContain("pôr do sol");
    expect(res.trip.days[0]).toEqual(t.days[0]);
    expect(res.trip.days[1].title).toBe("Graça ao entardecer");
    expect(res.trip.days[1].items.map((it) => it.placeId)).toEqual([miradouro.id, "osm:node/77"]);
    expect(res.trip.days[1].items[1].walkMinFromPrev).toBeGreaterThanOrEqual(1);
    expect(res.trip.places.some((p) => p.id === "osm:node/77")).toBe(true);
  });

  it("recusa dia inexistente com RefineError", async () => {
    await expect(
      refineTrip({
        trip: baseTrip(),
        request: { scope: "day", day: 9, instruction: "mais tranquilo" },
        model: modelReturning({ summary: "ok", days: [] }),
        fetchImpl: overpassReturning([]),
      }),
    ).rejects.toBeInstanceOf(RefineError);
  });

  it("no escopo trip evita repetir o mesmo lugar em dias diferentes", async () => {
    const model = modelReturning({
      summary: "Ritmo mais leve nos dois dias.",
      days: [
        {
          n: 1,
          type: "normal",
          title: "Dia 1 leve",
          summary: "Castelo sem pressa",
          items: [{ slot: "morning", placeId: castelo.id, title: "Castelo", note: "Vista", role: "anchor", durationMin: 90, tip: null, price: null }],
        },
        {
          n: 2,
          type: "normal",
          title: "Dia 2 leve",
          summary: "Miradouro",
          items: [
            { slot: "morning", placeId: castelo.id, title: "Repetido", note: "Não pode", role: "secondary", durationMin: 60, tip: null, price: null },
            { slot: "sunset", placeId: miradouro.id, title: "Miradouro da Graça", note: "Calma", role: "anchor", durationMin: 60, tip: null, price: null },
          ],
        },
      ],
    });

    const res = await refineTrip({
      trip: baseTrip(),
      request: { scope: "trip", instruction: "Deixe tudo mais leve" },
      model,
      fetchImpl: overpassReturning([]),
    });

    expect(res.trip.days[0].items.map((x) => x.placeId)).toEqual([castelo.id]);
    expect(res.trip.days[1].items.map((x) => x.placeId)).toEqual([miradouro.id]);
  });
});

describe("refineTrip e o idioma da viagem", () => {
  const promptOf = (m: ReturnType<typeof modelReturning>) => JSON.stringify(m.doGenerateCalls[0].prompt);
  const out = { summary: "ok", days: [{ n: 2, type: "normal", title: "X", summary: "", items: [] }] };
  it("viagem sem lang (antiga ou em português): prompt em português", async () => {
    const m = modelReturning(out);
    await refineTrip({ trip: baseTrip(), request: { scope: "day", day: 2, instruction: "more relaxed" }, model: m, fetchImpl: overpassReturning([]) });
    expect(promptOf(m)).toContain("Você está ajustando o roteiro");
    expect(promptOf(m)).toContain("Não escreva o nome do hotel nem fale de check-in nos textos: o código cuida da hospedagem.");
  });
  it.each([
    { name: "sem esqueleto, \"US$\" segue em reais: é a moeda dos preços gravados", frame: undefined, said: "US$", currency: "BRL" },
    { name: "com esqueleto em reais, \"US$\" não muda", frame: exampleFrame(), said: "US$", currency: "BRL" },
    { name: "com esqueleto em dólar, \"US$\" não muda", frame: { ...exampleFrame(), currency: "USD" }, said: "US$", currency: "USD" },
  ])("moeda dos preços: $name", async ({ frame, said, currency }) => {
    const m = modelReturning(out);
    const trip = { ...baseTrip(), frame };
    trip.profile.budget = { amount: 9000, currency: said };
    await refineTrip({ trip, request: { scope: "day", day: 2, instruction: "mais calmo" }, model: m, fetchImpl: overpassReturning([]) });
    expect(promptOf(m)).toContain(`Moeda: ${currency}`);
  });
  it("viagem em inglês: prompt em inglês", async () => {
    const m = modelReturning(out);
    await refineTrip({ trip: { ...baseTrip(), lang: "en" }, request: { scope: "day", day: 2, instruction: "mais calmo" }, model: m, fetchImpl: overpassReturning([]) });
    const p = promptOf(m);
    expect(p).toContain("You are adjusting the itinerary");
    expect(p).toContain("Don't write the hotel's name or mention check-in in the texts: the code handles the lodging.");
    expect(p).not.toContain("Você está ajustando");
  });
  it("reconhece pedidos de comida/bar em inglês e busca nightlife no Overpass", async () => {
    const f = overpassReturning([]);
    const m = modelReturning(out);
    await refineTrip({ trip: { ...baseTrip(), lang: "en" }, request: { scope: "day", day: 2, instruction: "More food and bars" }, model: m, fetchImpl: f });
    const bodies = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => decodeURIComponent(String((c[1] as RequestInit)?.body ?? "")));
    expect(bodies.some((b) => b.includes('(bar|pub)'))).toBe(true);
  });
});

describe("descrições dos esquemas de ajuste e troca", () => {
  it("todas têm tradução", async () => {
    const { asSchema } = await import("ai");
    const { untranslated } = await import("@/lib/i18n/schema");
    const { RefineOutputSchema } = await import("./refine");
    const { OptionsSchema } = await import("./swap");
    expect([...(await untranslated(asSchema(RefineOutputSchema))), ...(await untranslated(asSchema(OptionsSchema)))]).toEqual([]);
  });
});
