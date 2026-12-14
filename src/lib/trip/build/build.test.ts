import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { APICallError } from "ai";
import serpFixture from "@/lib/sources/__fixtures__/google_maps_search.json";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { frameDays } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";
import { emptyProfile } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";
import { haversineM, resetServerHealth, type Place } from "@/lib/tools/places";
import { groupAnchors } from "./anchor-groups";
import { buildTrip, generateDays, monthFromProfile, TripInputError } from "./build";
import { dayPlan } from "../days";
import { TripSchema, type Day, type ProgressEvent, type Trip } from "../schema";
import { BREAKFAST_TITLES, isBreakfastTitle } from "./meals";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const profile = mergeProfile(emptyProfile(), {
  destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14 },
  party: { type: "couple", size: 2 },
  when: { month: "novembro", days: 6 },
  pacing: "balanced",
  origin: "Recife",
  budget: { level: "moderate" },
  interests: ["museus"],
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "no",
});

const approved = (f: TripFrame = exampleFrame()): TripFrame => ({ ...f, status: "approved" });

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "build-test-"));
  savedKey = process.env.SERP_API_API_KEY;
  delete process.env.SERP_API_API_KEY;
  resetServerHealth();
});

/** Só nos testes em que a falha é esperada. */
const quiet = () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
};

afterEach(async () => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const ATTRACTION_TAGS = [
  { tourism: "museum", wikidata: "Q1" },
  { tourism: "viewpoint" },
  { tourism: "attraction", wikidata: "Q2" },
  { leisure: "park", name: "Parque" },
];

type El = { type: "node"; id: number; lat: number; lon: number; tags: Record<string, string> };

/**
 * Overpass simulado: 4 atrações perto do centro pedido (ids 101–104 em Lisboa, 201–204 no Porto) e `foodCount`
 * restaurantes a ~60 m do centro; com `restaurants`, só os que estão dentro do raio pedido.
 */
function fakeFetch(
  opts: {
    overpassStatus?: number;
    foodCount?: number;
    restaurants?: El[];
    attractionsAt?: (la: number, lo: number) => El[];
    serp?: (params: URLSearchParams) => unknown;
  } = {},
) {
  const calls = { overpass: [] as string[], serp: [] as URLSearchParams[] };
  const fn = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("archive-api")) {
      return new Response(
        JSON.stringify({ daily: { time: ["2025-11-01"], temperature_2m_max: [18], temperature_2m_min: [11], precipitation_sum: [2] } }),
      );
    }
    if (u.includes("serpapi.com")) {
      const params = new URL(u).searchParams;
      calls.serp.push(params);
      return new Response(JSON.stringify(opts.serp ? opts.serp(params) : serpFixture));
    }
    if (u.includes("overpass")) {
      const query = decodeURIComponent(String(init?.body ?? ""));
      calls.overpass.push(query);
      if (opts.overpassStatus) return new Response("", { status: opts.overpassStatus });
      const [, radius, lat, lon] = query.match(/around:(\d+),(-?[\d.]+),(-?[\d.]+)\)/) ?? [];
      const la = Number(lat);
      const lo = Number(lon);
      if (query.includes('"amenity"="restaurant"')) {
        if (opts.restaurants) {
          const inside = opts.restaurants.filter((r) => haversineM({ latitude: la, longitude: lo }, { latitude: r.lat, longitude: r.lon }) <= Number(radius));
          return new Response(JSON.stringify({ elements: inside }));
        }
        const key = Math.round(Math.abs(la * 1e4));
        return new Response(
          JSON.stringify({
            elements: Array.from({ length: opts.foodCount ?? 2 }, (_, k) => ({
              type: "node",
              id: 5_000_000 + key * 100 + k,
              lat: la + 0.0001 * (k + 1),
              lon: lo,
              tags: { name: `Tasca ${key}-${k}`, amenity: "restaurant" },
            })),
          }),
        );
      }
      if (opts.attractionsAt) return new Response(JSON.stringify({ elements: opts.attractionsAt(la, lo) }));
      const prefix = la > 40 ? 200 : 100;
      return new Response(
        JSON.stringify({
          elements: ATTRACTION_TAGS.map((tags, i) => ({
            type: "node",
            id: prefix + i + 1,
            lat: la + 0.002 * i,
            lon: lo,
            tags: { name: `Atração ${prefix + i + 1}`, ...tags },
          })),
        }),
      );
    }
    throw new Error("inesperado " + u);
  });
  return Object.assign(fn as unknown as typeof fetch, { calls });
}

type PlanItem = {
  slot: "morning" | "afternoon" | "sunset" | "evening";
  placeId: string | null;
  title: string;
  note: string;
  role: "anchor" | "secondary";
  durationMin: number | null;
  tip: string | null;
  price: { low: number; high: number } | null;
};
const I = (slot: PlanItem["slot"], id: number | string | null, role: PlanItem["role"], price: PlanItem["price"] = null): PlanItem => ({
  slot,
  placeId: id === null ? null : typeof id === "number" ? `osm:node/${id}` : id,
  title: id === null ? "Tempo livre" : `Atração ${id}`,
  note: "Encaixa no ritmo.",
  role,
  durationMin: 90,
  tip: role === "anchor" ? "Chegue cedo." : null,
  price,
});

const planDays = () => [
  { n: 1, type: "travel", title: "Chegada", summary: "Chegar e caminhar.", items: [I("sunset", 102, "secondary")] },
  { n: 2, type: "normal", title: "Museus", summary: "Arte.", items: [I("morning", 101, "anchor", { low: 15, high: 10 }), I("afternoon", 103, "anchor")] },
  {
    n: 3,
    type: "daytrip",
    title: "Parque",
    summary: "Verde.",
    items: [I("morning", 104, "anchor"), I("afternoon", 999, "anchor", { low: 40, high: 60 })],
  },
  { n: 4, type: "travel", title: "Para o Porto", summary: "Trem.", items: [] },
  { n: 5, type: "normal", title: "Porto", summary: "Ribeira.", items: [I("morning", 201, "anchor"), I("afternoon", 202, "secondary")] },
  // o código marcou dia 6 como travel: o modelo não pode trocar
  { n: 6, type: "normal", title: "Volta", summary: "Último passeio.", items: [I("morning", 203, "secondary")] },
];

const plan = (days = planDays()) => ({
  days,
  overview: { why: "Duas cidades sem pressa.", neighborhoods: [{ name: "Baixa", why: "Centro." }], checklist: ["Sapato confortável"] },
  costs: {
    flightPerPerson: { low: 900, high: 1600 },
    lodgingPerNight: { low: 300, high: 500 },
    foodPerDayPerPerson: { low: 100, high: 180 },
    localTransportPerDayPerPerson: { low: 20, high: 40 },
  },
});

const result = (obj: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(obj) }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage,
  warnings: [],
});

const model = (out: unknown = plan()) => new MockLanguageModelV4({ doGenerate: [result(out)] });

const run = (over: Partial<Parameters<typeof buildTrip>[0]> = {}) =>
  buildTrip({
    profile,
    frame: approved(),
    model: model(),
    fetchImpl: fakeFetch(),
    now: new Date("2026-10-05T12:00:00Z"),
    newId: () => "abcdefghij",
    cacheDir: join(dir, "cache"),
    usageFile: join(dir, "usage.json"),
    onProgress: () => {},
    ...over,
  });

const MEAL_KINDS = ["food", "cafe", "market"];
const kindOf = (trip: Trip, id: string | null) => trip.places.find((p) => p.id === id)?.kind;

describe("monthFromProfile", () => {
  it("entende data ISO e nome do mês em português", () => {
    expect(monthFromProfile({ ...profile, when: { startDate: "2026-12-03" } })).toBe(12);
    expect(monthFromProfile({ ...profile, when: { month: "Março" } })).toBe(3);
    expect(monthFromProfile({ ...profile, when: { month: "fim do ano" } })).toBeNull();
  });
});

describe("groupAnchors", () => {
  it("junta âncoras a até 1,5 km; no máximo 3 grupos, as demais vão para o mais próximo sem mover o centro", () => {
    const at = (lat: number) => ({ latitude: lat, longitude: -9.14 });
    // 38.70 e 38.705 (~560 m) juntos; 38.75 e 38.80 abrem os grupos 2 e 3; 38.85 e 38.86 entram à força no mais próximo (38.80)
    const groups = groupAnchors([at(38.7), at(38.705), at(38.75), at(38.8), at(38.85), at(38.86)]);
    expect(groups).toHaveLength(3);
    expect(groups[0]?.center?.latitude).toBeCloseTo(38.7025, 4);
    expect(groups[1]?.center?.latitude).toBeCloseTo(38.75, 4);
    expect(groups[2]?.center?.latitude).toBeCloseTo(38.8, 4);
    // raio = maior distância do centro a um membro + 800 m, com teto de 3 km
    expect(groups[0].radiusM).toBe(haversineM(groups[0].center, at(38.705)) + 800);
    expect(groups[1].radiusM).toBe(800);
    expect(groups[2].radiusM).toBe(3000);
  });
});

describe("buildTrip", () => {
  it("sem esqueleto aprovado: TripInputError", async () => {
    await expect(run({ frame: undefined })).rejects.toBeInstanceOf(TripInputError);
    await expect(run({ frame: exampleFrame() })).rejects.toThrow("Aprove o esqueleto primeiro.");
  });

  it("perfil incompleto: a mensagem diz o que falta em português", async () => {
    await expect(run({ profile: emptyProfile() })).rejects.toBeInstanceOf(TripInputError);
  });

  it("monta os dias do esqueleto com âncoras reais, refeições do código e o frame salvo", async () => {
    const events: ProgressEvent[] = [];
    const frame = approved();
    frame.bases[0].dayTrips = ["Sintra"];
    const fetchImpl = fakeFetch({ foodCount: 10 });
    const trip = await run({ frame, fetchImpl, onProgress: (e) => events.push(e) });

    expect(() => TripSchema.parse(trip)).not.toThrow();
    expect(trip.days.length).toBe(frameDays(frame));
    expect(trip.frame).toEqual(frame);
    expect(trip.days.map((d) => d.type)).toEqual(["travel", "normal", "daytrip", "travel", "normal", "travel"]);
    expect(trip.days.map((d) => d.base)).toEqual(["lisboa", "lisboa", "lisboa", "porto", "porto", "porto"]);

    // todo dia normal tem âncora com lugar que não é comida
    for (const d of trip.days.filter((x) => x.type === "normal")) {
      expect(d.items.some((it) => it.role === "anchor" && it.placeId && !MEAL_KINDS.includes(kindOf(trip, it.placeId)!))).toBe(true);
    }
    // itens do modelo (não refeição) só com lugares da lista de atrações; o inventado sai
    const attractionIds = new Set(trip.places.filter((p) => !MEAL_KINDS.includes(p.kind)).map((p) => p.id));
    const modelItems = trip.days.flatMap((d) => d.items).filter((it) => it.role !== "meal");
    for (const it of modelItems) if (it.placeId) expect(attractionIds.has(it.placeId)).toBe(true);
    expect(modelItems.some((it) => it.placeId === "osm:node/999")).toBe(false);
    expect(trip.days[2].items.filter((it) => it.role !== "meal").map((it) => it.placeId)).toEqual(["osm:node/104"]);

    // campos do item e faixa corrigida
    expect(trip.days[1].items.find((it) => it.placeId === "osm:node/101")).toMatchObject({
      role: "anchor",
      durationMin: 90,
      tip: "Chegue cedo.",
      price: { low: 10, high: 15 },
      title: "Atração 101",
    });

    // refeições: o código encaixa; o café do hotel vale a partir do 2º dia (dormiu lá); no máx. 2 com lugar
    expect(trip.days[0].items.some((it) => it.title === "Café da manhã no hotel")).toBe(false);
    expect(trip.days[1].items[0]).toMatchObject({ title: "Café da manhã no hotel", role: "meal", placeId: null });
    for (const d of trip.days) {
      const meals = d.items.filter((it) => it.role === "meal");
      expect(meals.filter((m) => m.placeId).length).toBeLessThanOrEqual(2);
      for (const m of meals) if (m.near !== undefined) expect(d.items[m.near].role).toBe("anchor");
    }
    const lunch2 = trip.days[1].items.find((it) => it.slot === "lunch")!;
    expect(kindOf(trip, lunch2.placeId)).toBe("food");
    // nenhum restaurante se repete na viagem
    const mealIds = trip.days.flatMap((d) => d.items).filter((it) => it.role === "meal" && it.placeId).map((it) => it.placeId);
    expect(new Set(mealIds).size).toBe(mealIds.length);

    // a comida é buscada perto das âncoras: raio do grupo (≥ 800 m, ≤ 3 km), até 20 lugares por grupo
    const foodQueries = fetchImpl.calls.overpass.filter((q) => q.includes('"amenity"="restaurant"'));
    expect(foodQueries.length).toBeGreaterThan(0);
    for (const q of foodQueries) {
      const r = Number(q.match(/around:(\d+),/)![1]);
      expect(r).toBeGreaterThanOrEqual(800);
      expect(r).toBeLessThanOrEqual(3000);
    }
    expect(trip.places.filter((p) => p.kind === "food" && p.baseId === "lisboa").length).toBe(10);
    // cada lugar guarda a base (id) além do nome
    expect(trip.places.find((p) => p.id === "osm:node/101")).toMatchObject({ area: "Lisboa", baseId: "lisboa" });

    expect(events.map((e) => `${e.step}:${e.status}`)).toEqual([
      "areas:running",
      "areas:done",
      "climate:running",
      "climate:done",
      "plan:running",
      "plan:done",
      "places:running",
      "places:done",
      "check:running",
      "check:done",
    ]);
    expect(events[1].detail).toBe("8 atrações em 2 bases");
    expect(events.find((e) => e.step === "check" && e.status === "done")?.detail).toMatch(/1 item fora da lista/);
    expect(trip.climate).toMatchObject({ ok: true, month: 11 });
  });

  it("o check-in vem do hotel escolhido: 1º item da tarde no 1º dia de cada base; o prompt proíbe falar de hotel", async () => {
    const m = model();
    const trip = await run({ model: m });
    expect(TripSchema.safeParse(trip).success).toBe(true);
    const firstOf = (base: string) => trip.days.find((d) => d.base === base)!;
    const checkIn = (d: (typeof trip.days)[number]) => d.items.filter((it) => it.role === "lodging");
    expect(checkIn(firstOf("lisboa")).map((it) => it.title)).toEqual(["Check-in: Hotel Baixa Sol"]);
    expect(checkIn(firstOf("porto")).map((it) => it.title)).toEqual(["Check-in: Pousada da Ribeira"]);
    expect(trip.days.flatMap(checkIn)).toHaveLength(2);
    const d1 = firstOf("lisboa");
    expect(d1.items.find((it) => it.slot === "afternoon")?.role).toBe("lodging");
    expect(JSON.stringify(m.doGenerateCalls[0].prompt)).toContain("Não escreva o nome do hotel nem fale de check-in nos textos: o código cuida da hospedagem.");
  });

  it("o prompt traz o plano de dias, as atrações por base, o ritmo e os bate-voltas", async () => {
    const m = model();
    const frame = approved();
    frame.bases[0].dayTrips = ["Sintra"];
    await run({ model: m, frame });
    const prompt = JSON.stringify(m.doGenerateCalls[0].prompt);
    expect(prompt).toContain("Dia 1 (10/11, terça-feira) — Lisboa — travel");
    expect(prompt).toContain("Dia 2 (11/11, quarta-feira) — Lisboa — normal");
    expect(prompt).toContain("### Lisboa (lisboa)");
    expect(prompt).toContain("P1 | Atração 101 | museum");
    expect(prompt).toContain("Zona A");
    expect(prompt).toContain("Hospedagem escolhida:");
    expect(prompt).toContain("### Porto (porto)");
    expect(prompt).toContain("Sintra");
    expect(prompt).toContain("2 âncoras");
    expect(prompt).toContain("Trem");
    expect(prompt).not.toContain("meio dia livre a cada ~4 dias");
  });

  it("com esqueleto, não pede costs ao modelo: sai do prompt e o plano sem costs é aceito", async () => {
    const m = model();
    await run({ model: m });
    expect(JSON.stringify(m.doGenerateCalls[0].prompt)).not.toContain("costs");
    const { costs, ...semCustos } = plan();
    void costs;
    const trip = await run({ model: model(semCustos) });
    expect(trip.costs).toBeUndefined();
    expect(() => TripSchema.parse(trip)).not.toThrow();
  });

  it("ritmo tranquilo ou criança pequena: pede meio dia livre a cada ~4 dias", async () => {
    const m = model();
    await run({ model: m, profile: mergeProfile(profile, { pacing: "slow" }) });
    const prompt = JSON.stringify(m.doGenerateCalls[0].prompt);
    expect(prompt).toContain("1 âncora + 1 secundária");
    expect(prompt).toContain("meio dia livre a cada ~4 dias");

    const m2 = model();
    const frame = approved();
    frame.people = { adults: 2, children: 1, childrenAges: [4] };
    await run({ model: m2, frame });
    expect(JSON.stringify(m2.doGenerateCalls[0].prompt)).toContain("meio dia livre a cada ~4 dias");
  });

  it("dia normal só com comida ou sem lugar vira livre quando não há atrações disponíveis na base", async () => {
    const events: ProgressEvent[] = [];
    const days = planDays();
    days[4] = {
      ...days[4],
      items: [
        { ...I("morning", null, "anchor"), title: "Almoço demorado" },
        { ...I("afternoon", "osm:node/5000", "anchor"), title: "Restaurante" },
      ],
    };
    const lisboa = [
      { type: "node" as const, id: 101, lat: 38.72, lon: -9.14, tags: { name: "Atração 101", tourism: "museum" } },
      { type: "node" as const, id: 102, lat: 38.721, lon: -9.14, tags: { name: "Atração 102", tourism: "viewpoint" } },
      { type: "node" as const, id: 103, lat: 38.722, lon: -9.14, tags: { name: "Atração 103", tourism: "attraction" } },
      { type: "node" as const, id: 104, lat: 38.723, lon: -9.14, tags: { name: "Atração 104", tourism: "park" } },
    ];
    const trip = await run({
      model: model(plan(days)),
      fetchImpl: fakeFetch({ attractionsAt: (la) => (la > 40 ? [] : lisboa) }),
      onProgress: (e) => events.push(e),
    });
    expect(trip.days[4].type).toBe("free");
    expect(events.find((e) => e.step === "check" && e.status === "done")?.detail).toContain("Dia 5 ficou livre");
  });

  it("dia normal com lugar mas sem âncora: o primeiro lugar vira âncora", async () => {
    const days = planDays();
    days[4] = { ...days[4], items: [I("morning", 201, "secondary"), I("afternoon", 202, "secondary")] };
    const trip = await run({ model: model(plan(days)) });
    expect(trip.days[4].items.find((it) => it.placeId === "osm:node/201")?.role).toBe("anchor");
  });

  it("com a chave da SerpApi, gasta no máximo 24 buscas no roteiro inteiro", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    const fetchImpl = fakeFetch();
    const trip = await run({ fetchImpl });
    expect(fetchImpl.calls.serp.length).toBeGreaterThan(0);
    expect(fetchImpl.calls.serp.length).toBeLessThanOrEqual(24);
    expect(() => TripSchema.parse(trip)).not.toThrow();
  });

  it("OpenStreetMap fora do ar: sai uma viagem válida, com dias livres", async () => {
    quiet();
    const trip = await run({ fetchImpl: fakeFetch({ overpassStatus: 504 }), model: model() });
    expect(() => TripSchema.parse(trip)).not.toThrow();
    expect(trip.days.filter((d) => d.type === "normal")).toEqual([]);
  });

  it("erro de API do modelo sobe para a rota", async () => {
    quiet();
    const m = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: "API key not valid", url: "https://x", requestBodyValues: {}, statusCode: 401, isRetryable: false });
      },
    });
    await expect(run({ model: m })).rejects.toThrow(/API key not valid/);
  });

  it("atração de outra base sai do dia, com aviso, e não gera busca de comida na cidade errada", async () => {
    const events: ProgressEvent[] = [];
    const days = planDays();
    days[1] = { ...days[1], items: [...days[1].items, I("evening", 204, "anchor")] };
    const fetchImpl = fakeFetch();
    const trip = await run({ model: model(plan(days)), fetchImpl, onProgress: (e) => events.push(e) });
    expect(trip.days[1].items.some((it) => it.placeId === "osm:node/204")).toBe(false);
    expect(events.find((e) => e.step === "check" && e.status === "done")?.detail).toMatch(/2 itens fora da lista/);
    // no Porto, só 1 busca de comida (a do dia 5): a atração do Porto no dia de Lisboa não abre outro grupo
    const centers = fetchImpl.calls.overpass
      .filter((q) => q.includes('"amenity"="restaurant"'))
      .map((q) => Number(q.match(/around:\d+,(-?[\d.]+),/)![1]));
    expect(centers.filter((lat) => lat > 41)).toHaveLength(1);
  });

  it("bate-volta sem dayTrips na base vale como dia normal (e vira livre se não restarem atrações)", async () => {
    const days = planDays();
    days[2] = { ...days[2], type: "daytrip", items: [I("morning", null, "anchor")] };
    const porto = [{ type: "node" as const, id: 201, lat: 41.15, lon: -8.61, tags: { name: "Atração 201", tourism: "museum" } }];
    const trip = await run({
      model: model(plan(days)),
      fetchImpl: fakeFetch({ attractionsAt: (la) => (la > 40 ? porto : []) }),
    });
    expect(trip.days[2].type).toBe("free");
  });

  it("dia de deslocamento: no máximo 1 item com lugar, como secundária", async () => {
    const days = planDays();
    days[0] = { ...days[0], items: [I("afternoon", 102, "anchor"), I("sunset", 103, "anchor")] };
    const trip = await run({ model: model(plan(days)) });
    const placed = trip.days[0].items.filter((it) => it.placeId && it.role !== "meal");
    expect(placed).toHaveLength(1);
    expect(placed[0].role).toBe("secondary");
  });

  it("dia do modelo pelo n; a posição só vale se ainda não foi usada", async () => {
    // o modelo pulou o dia 1: o 1º dia devolvido é o n 2
    const days = planDays().slice(1);
    days.push({ n: 7, type: "normal", title: "Extra", summary: "", items: [] });
    const trip = await run({ model: model(plan(days)) });
    expect(trip.days[0].title).toBe("Museus");
    expect(trip.days[1].title).not.toBe("Museus");
    expect(trip.days.filter((d) => d.title === "Museus")).toHaveLength(1);
  });

  it("âncoras a 1,4 km uma da outra recebem almoço de um restaurante a 300 m delas", async () => {
    const at = (id: number, lat: number, lon: number, tags: Record<string, string>): El => ({ type: "node", id, lat, lon, tags: { name: `Atração ${id}`, ...tags } });
    const lisboa = [at(101, 38.72, -9.14, { tourism: "museum", wikidata: "Q1" }), at(102, 38.7326, -9.14, { tourism: "viewpoint" })];
    const porto = [at(201, 41.15, -8.61, { tourism: "museum" })];
    const restaurants: El[] = [
      { type: "node", id: 7001, lat: 38.7353, lon: -9.14, tags: { name: "Perto do 102", amenity: "restaurant" } },
      { type: "node", id: 7002, lat: 38.7173, lon: -9.14, tags: { name: "Perto do 101", amenity: "restaurant" } },
    ];
    const days = planDays();
    days[0] = { ...days[0], items: [] };
    days[1] = { ...days[1], items: [I("morning", 102, "anchor"), I("afternoon", 101, "anchor")] };
    const trip = await run({
      model: model(plan(days)),
      fetchImpl: fakeFetch({ restaurants, attractionsAt: (la) => (la > 40 ? porto : lisboa) }),
    });
    const d2 = trip.days[1].items;
    expect(d2.find((it) => it.slot === "lunch")?.placeId).toBe("osm:node/7001");
    expect(d2.find((it) => it.role === "meal" && it.slot === "evening")?.placeId).toBe("osm:node/7002");
  });

  it("3 bases: as atrações usam no máximo 24 − 2×3 buscas e sobra busca de comida no Google", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    const frame = approved();
    frame.bases = [
      { ...frame.bases[0], nights: 2 },
      { ...frame.bases[1], id: "coimbra", name: "Coimbra", latitude: 40.2, longitude: -8.42, nights: 2 },
      { ...frame.bases[1], nights: 1 },
    ];
    frame.legs = [frame.legs[0], frame.legs[1], { ...frame.legs[1], from: "Coimbra", to: "Porto" }, frame.legs[2]];
    const serp = (params: URLSearchParams) => {
      const [lat, lon] = params.get("ll")!.slice(1).split(",").map(Number);
      const food = params.get("q") === "restaurantes";
      return {
        local_results: [
          {
            title: food ? `Tasca ${lat}` : `Atração ${lat} ${params.get("q")}`,
            place_id: `${food ? "R" : "A"}${lat}-${params.get("q")}`,
            gps_coordinates: { latitude: lat + (food ? 0.001 : 0), longitude: lon },
            rating: 4.5,
            reviews: 100,
            type: food ? "Restaurant" : "Tourist attraction",
          },
        ],
      };
    };
    const id = (lat: number, baseName: string) => `google:A${lat}-atrações turísticas ${baseName}`;
    const days = [
      { n: 1, type: "travel", title: "Chegada", summary: "", items: [] },
      { n: 2, type: "normal", title: "Lisboa", summary: "", items: [I("morning", id(38.72, "Lisboa"), "anchor")] },
      { n: 3, type: "travel", title: "Coimbra", summary: "", items: [] },
      { n: 4, type: "normal", title: "Coimbra", summary: "", items: [I("morning", id(40.2, "Coimbra"), "anchor")] },
      { n: 5, type: "travel", title: "Porto", summary: "", items: [] },
      { n: 6, type: "travel", title: "Volta", summary: "", items: [] },
    ];
    const fetchImpl = fakeFetch({ serp });
    const trip = await run({
      frame,
      fetchImpl,
      model: model(plan(days as ReturnType<typeof planDays>)),
      profile: mergeProfile(profile, { interests: ["museus", "arte"] }),
    });
    const attractionSearches = fetchImpl.calls.serp.filter((p) => p.get("q") !== "restaurantes");
    const foodSearches = fetchImpl.calls.serp.filter((p) => p.get("q") === "restaurantes");
    expect(attractionSearches.length).toBeLessThanOrEqual(18);
    expect(foodSearches.length).toBeGreaterThanOrEqual(1);
    expect(fetchImpl.calls.serp.length).toBeLessThanOrEqual(24);
    expect(trip.days[1].items.find((it) => it.slot === "lunch")?.placeId).toBe("google:R38.72-restaurantes");
  });

  it("preserva role, durationMin, tip e price em paradas nomeadas sem placeId", async () => {
    const days = planDays();
    days[1] = {
      ...days[1],
      items: [
        {
          slot: "morning",
          placeId: null,
          title: "Passeio por Alfama",
          note: "Miradouros e vielas antigas.",
          role: "anchor",
          durationMin: 150,
          tip: "Pegue o elétrico 28 cedo.",
          price: { low: 5, high: 3 },
        },
      ],
    };
    const trip = await run({ model: model(plan(days)) });
    expect(trip.days[1].type).toBe("normal");
    expect(trip.days[1].items.find((it) => it.title === "Passeio por Alfama")).toMatchObject({
      placeId: null,
      role: "anchor",
      durationMin: 150,
      tip: "Pegue o elétrico 28 cedo.",
      price: { low: 3, high: 5 },
    });
  });

  it("viagem de 10 dias gera em 2 blocos e informa títulos já usados no bloco seguinte", async () => {
    const frame = approved();
    frame.dates = { ...frame.dates, start: "2026-11-01", end: "2026-11-10" };
    frame.bases = [
      { ...frame.bases[0], nights: 5 },
      { ...frame.bases[1], nights: 4 },
    ];
    const chunk1 = {
      ...plan([
        { n: 1, type: "travel", title: "Chegada", summary: "", items: [] },
        { n: 2, type: "normal", title: "Centro Histórico", summary: "", items: [I("morning", 101, "anchor")] },
        { n: 3, type: "normal", title: "Miradouros", summary: "", items: [I("morning", 102, "anchor")] },
        { n: 4, type: "normal", title: "Belém", summary: "", items: [I("morning", 103, "anchor")] },
        { n: 5, type: "normal", title: "Parques", summary: "", items: [I("morning", 104, "anchor")] },
        { n: 6, type: "travel", title: "Ida ao Porto", summary: "", items: [] },
      ] as ReturnType<typeof planDays>),
    };
    const chunk2 = {
      days: [
        { n: 7, type: "normal", title: "Ribeira", summary: "", items: [I("morning", 201, "anchor")] },
        { n: 8, type: "normal", title: "Caves de Gaia", summary: "", items: [I("morning", 202, "anchor")] },
        { n: 9, type: "normal", title: "Foz do Douro", summary: "", items: [I("morning", 203, "anchor")] },
        { n: 10, type: "travel", title: "Volta", summary: "", items: [] },
      ],
    };
    const m = new MockLanguageModelV4({ doGenerate: [result(chunk1), result(chunk2)] });
    const trip = await run({
      frame,
      profile: mergeProfile(profile, { when: { month: "novembro", days: 10 } }),
      model: m,
    });
    expect(m.doGenerateCalls).toHaveLength(2);
    expect(trip.days).toHaveLength(10);
    expect(trip.days[8].title).toBe("Foz do Douro");
    expect(JSON.stringify(m.doGenerateCalls[1].prompt)).toContain("Atração 101");
  });

  it("resolve aliases curtos P1/P2 para IDs do Google, preserva time e faz fallback pelo título", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    const serp = (params: URLSearchParams) => {
      const [lat, lon] = params.get("ll")!.slice(1).split(",").map(Number);
      const q = params.get("q") ?? "";
      if (q === "restaurantes") {
        return {
          local_results: [
            { title: `Tasca ${lat}`, place_id: `R${lat}`, gps_coordinates: { latitude: lat + 0.001, longitude: lon }, rating: 4.5, reviews: 100, type: "Restaurant" },
          ],
        };
      }
      if (lat < 40) {
        return {
          local_results: [
            { title: "Mosteiro dos Jerónimos", place_id: "ChIJ_JERONIMOS_LONGO", gps_coordinates: { latitude: 38.72, longitude: -9.14 }, rating: 4.9, reviews: 50000, type: "Tourist attraction" },
            { title: "Castelo de São Jorge", place_id: "ChIJ_CASTELO_LONGO", gps_coordinates: { latitude: 38.722, longitude: -9.14 }, rating: 4.7, reviews: 30000, type: "Tourist attraction" },
          ],
        };
      }
      return {
        local_results: [
          { title: "Livraria Lello", place_id: "ChIJ_LELLO_LONGO", gps_coordinates: { latitude: 41.15, longitude: -8.61 }, rating: 4.6, reviews: 20000, type: "Tourist attraction" },
        ],
      };
    };
    const days = [
      { n: 1, type: "travel", title: "Chegada", summary: "", items: [] },
      {
        n: 2,
        type: "normal",
        title: "Lisboa Histórica",
        summary: "",
        items: [
          { ...I("morning", "P1", "anchor"), time: "09:30", title: "Mosteiro dos Jerónimos" },
          { ...I("afternoon", "id-quebrado-xyz", "secondary"), time: "14:00", title: "Castelo de São Jorge" },
        ],
      },
      { n: 3, type: "normal", title: "Descanso", summary: "", items: [] },
      { n: 4, type: "travel", title: "Porto", summary: "", items: [] },
      { n: 5, type: "normal", title: "Porto Clássico", summary: "", items: [{ ...I("morning", "P3", "anchor"), title: "Livraria Lello" }] },
      { n: 6, type: "travel", title: "Volta", summary: "", items: [] },
    ];
    const trip = await run({
      fetchImpl: fakeFetch({ serp }),
      model: model(plan(days as ReturnType<typeof planDays>)),
    });
    const d2 = trip.days[1];
    expect(d2.items.find((it) => it.title === "Mosteiro dos Jerónimos")).toMatchObject({
      placeId: "google:ChIJ_JERONIMOS_LONGO",
      time: "09:30",
    });
    expect(d2.items.find((it) => it.title === "Castelo de São Jorge")).toMatchObject({
      placeId: "google:ChIJ_CASTELO_LONGO",
      time: "14:00",
    });
    expect(trip.days[4].items.find((it) => it.title === "Livraria Lello")?.placeId).toBe("google:ChIJ_LELLO_LONGO");
  });

  it("rede de segurança preenche dia normal vazio respeitando dias fechados (closedDays)", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    // Dia 2 cai em 11/11 (quarta-feira = wed): atração fechada quarta fica de fora da seleção automática
    const serp = (params: URLSearchParams) => {
      const [lat] = params.get("ll")!.slice(1).split(",").map(Number);
      if (params.get("q") === "restaurantes") return { local_results: [] };
      if (lat < 40) {
        return {
          local_results: [
            {
              title: "Museu Fechado Quarta",
              place_id: "closed-wed",
              gps_coordinates: { latitude: 38.72, longitude: -9.14 },
              rating: 5.0,
              reviews: 99000,
              type: "Museum",
              operating_hours: { wednesday: "Closed", thursday: "10:00 AM–6:00 PM" },
            },
            {
              title: "Miradouro Aberto Sempre",
              place_id: "open-always",
              gps_coordinates: { latitude: 38.721, longitude: -9.14 },
              rating: 4.7,
              reviews: 12000,
              type: "Scenic spot",
            },
          ],
        };
      }
      return {
        local_results: [{ title: "Ribeira", place_id: "rib", gps_coordinates: { latitude: 41.15, longitude: -8.61 }, rating: 4.8, reviews: 5000, type: "Tourist attraction" }],
      };
    };
    const days = [
      { n: 1, type: "travel", title: "Chegada", summary: "", items: [] },
      { n: 2, type: "free", title: "Milão Vazio", summary: "", items: [] },
      { n: 3, type: "normal", title: "Dia 3", summary: "", items: [{ ...I("morning", "P1", "anchor"), title: "Museu Fechado Quarta" }] },
      { n: 4, type: "travel", title: "Porto", summary: "", items: [] },
      { n: 5, type: "normal", title: "Porto", summary: "", items: [] },
      { n: 6, type: "travel", title: "Volta", summary: "", items: [] },
    ];
    const trip = await run({
      fetchImpl: fakeFetch({ serp }),
      model: model(plan(days as ReturnType<typeof planDays>)),
    });
    expect(trip.days[1].type).toBe("normal");
    expect(trip.days[1].items.some((it) => it.placeId === "google:open-always")).toBe(true);
    expect(trip.days[1].items.some((it) => it.placeId === "google:closed-wed")).toBe(false);
    // Dia 3 (quinta) pode usar o Museu que estava fechado só na quarta
    expect(trip.days[2].items.some((it) => it.placeId === "google:closed-wed")).toBe(true);
  });

  it("garante >= 2 visitas/atrações por dia intermediário (inclusive troca de base), mantendo chegada/partida leves", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    const serp = (params: URLSearchParams) => {
      const [lat] = params.get("ll")!.slice(1).split(",").map(Number);
      if (params.get("q") === "restaurantes") return { local_results: [] };
      const prefix = lat < 40 ? "L" : "P";
      return {
        local_results: [1, 2, 3, 4, 5].map((k) => ({
          title: `${prefix} Atração ${k}`,
          place_id: `${prefix}${k}`,
          gps_coordinates: { latitude: lat + k * 0.002, longitude: -9.14 },
          rating: 4.8 - k * 0.1,
          reviews: 1000 - k * 50,
          type: "Tourist attraction",
        })),
      };
    };
    const days = [
      { n: 1, type: "travel", title: "Chegada", summary: "", items: [I("afternoon", "google:L1", "anchor"), I("sunset", "google:L2", "anchor")] },
      { n: 2, type: "normal", title: "Lisboa 1", summary: "", items: [{ ...I("morning", "google:L1", "anchor"), title: "L Atração 1" }] },
      { n: 3, type: "normal", title: "Lisboa 2", summary: "", items: [] },
      { n: 4, type: "travel", title: "Ida ao Porto", summary: "", items: [] },
      { n: 5, type: "normal", title: "Porto 1", summary: "", items: [{ ...I("morning", "google:P1", "anchor"), title: "P Atração 1" }] },
      { n: 6, type: "travel", title: "Volta", summary: "", items: [I("morning", "google:P2", "anchor"), I("afternoon", "google:P3", "anchor")] },
    ];
    const trip = await run({
      fetchImpl: fakeFetch({ serp }),
      model: model(plan(days as ReturnType<typeof planDays>)),
    });
    const nonMealPlaced = (n: number) => trip.days[n - 1].items.filter((it) => it.placeId && it.role !== "meal");
    // Dia 1 (chegada) e Dia 6 (partida): máximo 1 atividade leve
    expect(nonMealPlaced(1)).toHaveLength(1);
    expect(nonMealPlaced(1)[0].role).toBe("secondary");
    expect(nonMealPlaced(6)).toHaveLength(1);
    expect(nonMealPlaced(6)[0].role).toBe("secondary");
    // Todos os dias intermediários (Dias 2, 3, 4, 5 — inclusive o travel intermediário) têm >= 2 atrações
    for (const d of [2, 3, 4, 5]) {
      expect(nonMealPlaced(d).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("base repetida na volta (lisboa -> porto -> lisboa-2) reaproveita atrações não usadas da mesma cidade", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    const f = approved();
    f.bases = [
      { ...f.bases[0], nights: 2 },
      { ...f.bases[1], nights: 1 },
      { ...f.bases[0], id: "lisboa-2", name: "Lisboa", nights: 2 },
    ];
    f.legs = [f.legs[0], f.legs[1], { ...f.legs[1], from: "Porto", to: "Lisboa" }, f.legs[2]];
    const serp = (params: URLSearchParams) => {
      const [lat] = params.get("ll")!.slice(1).split(",").map(Number);
      if (params.get("q") === "restaurantes") return { local_results: [] };
      if (lat < 40) {
        return {
          local_results: [1, 2, 3, 4, 5, 6].map((k) => ({
            title: `Lisboa Spot ${k}`,
            place_id: `LIS${k}`,
            gps_coordinates: { latitude: 38.72 + k * 0.002, longitude: -9.14 },
            rating: 4.9 - k * 0.05,
            reviews: 5000 - k * 100,
            type: "Tourist attraction",
          })),
        };
      }
      return {
        local_results: [1, 2, 3].map((k) => ({
          title: `Porto Spot ${k}`,
          place_id: `OPO${k}`,
          gps_coordinates: { latitude: 41.15 + k * 0.002, longitude: -8.61 },
          rating: 4.8,
          reviews: 1000,
          type: "Tourist attraction",
        })),
      };
    };
    const days = [
      { n: 1, type: "travel", title: "Chegada", summary: "", items: [] },
      { n: 2, type: "normal", title: "Lisboa", summary: "", items: [{ ...I("morning", "google:LIS1", "anchor"), title: "Lisboa Spot 1" }] },
      { n: 3, type: "travel", title: "Porto", summary: "", items: [] },
      { n: 4, type: "travel", title: "Volta a Lisboa", summary: "", items: [] },
      { n: 5, type: "normal", title: "Lisboa Final", summary: "", items: [] },
      { n: 6, type: "travel", title: "Partida", summary: "", items: [] },
    ];
    const trip = await run({
      frame: f,
      fetchImpl: fakeFetch({ serp }),
      model: model(plan(days as ReturnType<typeof planDays>)),
    });
    const d5Stops = trip.days[4].items.filter((it) => it.placeId && it.role !== "meal");
    expect(d5Stops.length).toBeGreaterThanOrEqual(2);
    const allUsedIds = trip.days.flatMap((d) => d.items.filter((it) => it.placeId && it.role !== "meal").map((it) => it.placeId));
    expect(new Set(allUsedIds).size).toBe(allUsedIds.length);
  });

  it("isola aliases curtos (P1..Pn) entre blocos de uma viagem longa com cidade repetida", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    const f = approved();
    f.bases = [
      { ...f.bases[0], nights: 3 },
      { ...f.bases[1], nights: 2 },
      { ...f.bases[0], id: "lisboa-2", name: "Lisboa", nights: 2 },
    ];
    f.legs = [f.legs[0], f.legs[1], { ...f.legs[1], from: "Porto", to: "Lisboa" }, f.legs[2]];
    const serp = (params: URLSearchParams) => {
      const [lat] = params.get("ll")!.slice(1).split(",").map(Number);
      if (params.get("q") === "restaurantes") return { local_results: [] };
      if (lat < 40) {
        return {
          local_results: [1, 2, 3, 4, 5, 6, 7, 8].map((k) => ({
            title: `Lisboa Spot ${k}`,
            place_id: `LIS${k}`,
            gps_coordinates: { latitude: 38.72 + k * 0.002, longitude: -9.14 },
            rating: 4.9 - k * 0.02,
            reviews: 8000 - k * 200,
            type: "Tourist attraction",
          })),
        };
      }
      return {
        local_results: [1, 2, 3, 4, 5].map((k) => ({
          title: `Porto Spot ${k}`,
          place_id: `OPO${k}`,
          gps_coordinates: { latitude: 41.15 + k * 0.002, longitude: -8.61 },
          rating: 4.8 - k * 0.02,
          reviews: 4000 - k * 200,
          type: "Tourist attraction",
        })),
      };
    };
    const chunk0Days = [
      { n: 1, type: "travel", title: "Chegada", summary: "", items: [] },
      {
        n: 2,
        type: "normal",
        title: "Lisboa Dia 2",
        summary: "",
        items: [
          { ...I("morning", "P1", "anchor"), title: "Lisboa Spot 1", note: "Nota do Spot 1" },
          { ...I("afternoon", "P2", "secondary"), title: "Lisboa Spot 2", note: "Nota do Spot 2" },
        ],
      },
      {
        n: 3,
        type: "normal",
        title: "Lisboa Dia 3",
        summary: "",
        items: [{ ...I("morning", "P3", "anchor"), title: "Lisboa Spot 3", note: "Nota do Spot 3" }],
      },
      { n: 4, type: "travel", title: "Para o Porto", summary: "", items: [] },
      { n: 5, type: "normal", title: "Porto Dia 5", summary: "", items: [] },
      { n: 6, type: "travel", title: "Volta a Lisboa", summary: "", items: [] },
    ];
    const chunk1Days = [
      {
        n: 7,
        type: "normal",
        title: "Lisboa Volta",
        summary: "",
        items: [{ ...I("morning", "P1", "anchor"), title: "Lisboa Spot 4", note: "Nota do Spot 4" }],
      },
      { n: 8, type: "travel", title: "Partida", summary: "", items: [] },
    ];
    const twoChunkModel = new MockLanguageModelV4({
      doGenerate: [result(plan(chunk0Days as ReturnType<typeof planDays>)), result({ days: chunk1Days })],
    });
    const trip = await run({
      frame: f,
      fetchImpl: fakeFetch({ serp }),
      model: twoChunkModel,
    });
    expect(trip.days).toHaveLength(8);
    const day2Spot1 = trip.days[1].items.find((it) => it.note === "Nota do Spot 1");
    expect(day2Spot1?.title).toBe("Lisboa Spot 1");
    const day7Spot4 = trip.days[6].items.find((it) => it.note === "Nota do Spot 4");
    expect(day7Spot4?.placeId).toBeTruthy();
    expect(day7Spot4?.title).not.toBe("Lisboa Spot 1");
    for (const d of [2, 3, 4, 5, 6, 7]) {
      const nonMealPlaced = trip.days[d - 1].items.filter((it) => it.placeId && it.role !== "meal");
      expect(nonMealPlaced.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("generateDays", () => {
  const gen = (over: Partial<Parameters<typeof generateDays>[0]> = {}) =>
    generateDays({
      profile,
      frame: approved(),
      planned: dayPlan(approved()),
      model: model(),
      fetchImpl: fakeFetch(),
      now: new Date("2026-10-05T12:00:00Z"),
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
      ...over,
    });
  const placed = (d: Day) => d.items.filter((it) => it.placeId && it.role !== "meal");
  const latOf = (q: string) => Number(q.match(/around:\d+,(-?[\d.]+),/)![1]);

  it("só os dias da base B: devolve esses dias com os n pedidos e não busca nada da base A", async () => {
    const frame = approved();
    const planned = dayPlan(frame).filter((d) => d.base === "porto");
    const fetchImpl = fakeFetch();
    const m = model({
      days: [
        { n: 4, type: "travel", title: "Para o Porto", summary: "Trem.", items: [I("afternoon", 202, "anchor"), I("sunset", 204, "secondary")] },
        { n: 5, type: "normal", title: "Porto", summary: "Ribeira.", items: [I("morning", 201, "anchor")] },
        { n: 6, type: "normal", title: "Volta", summary: "", items: [I("morning", 203, "secondary")] },
      ],
    });
    const ac = new AbortController();
    const out = await gen({ frame, planned, fetchImpl, model: m, signal: ac.signal });

    expect(out.days.map((d) => [d.n, d.base, d.type])).toEqual([
      [4, "porto", "travel"],
      [5, "porto", "normal"],
      [6, "porto", "travel"],
    ]);
    // nenhuma busca em Lisboa (lat < 40): nem atração nem comida; e o clima fica com o buildTrip
    expect(fetchImpl.calls.overpass.length).toBeGreaterThan(0);
    expect(fetchImpl.calls.overpass.filter((q) => latOf(q) < 40)).toEqual([]);
    expect(vi.mocked(fetchImpl).mock.calls.some(([u]) => String(u).includes("archive-api"))).toBe(false);
    expect(out.places.length).toBeGreaterThan(0);
    expect(out.places.every((p) => p.baseId === "porto")).toBe(true);

    // o prompt só traz o Porto; o dia 4 é a troca de base (trem), não a chegada de avião
    const prompt = JSON.stringify(m.doGenerateCalls[0].prompt);
    expect(prompt).toContain("### Porto (porto)");
    expect(prompt).not.toContain("### Lisboa");
    expect(prompt).toContain("Dia 4 (13/11, sexta-feira) — Porto — travel (Trem Lisboa → Porto, ~3 h)");
    expect(prompt).toContain("Dia 6 (15/11, domingo) — Porto — travel (Avião Porto → Recife)");
    expect(m.doGenerateCalls[0].abortSignal).toBeDefined();

    // o dia 4 é troca de base no meio da viagem (não é a chegada): as 2 atrações ficam; só o dia 6 (volta) fica leve
    expect(placed(out.days[0]).map((it) => it.placeId)).toEqual(["osm:node/202", "osm:node/204"]);
    expect(placed(out.days[2])).toHaveLength(1);
    // check-in fica para quem chama (reconcileLodging da viagem inteira)
    expect(out.days.flatMap((d) => d.items).some((it) => it.role === "lodging")).toBe(false);
  });

  it("lugar usado em existing.days não volta nos dias gerados; o catálogo é reaproveitado", async () => {
    const frame = approved();
    const planned = dayPlan(frame).filter((d) => d.n === 5);
    const p201: Place = {
      id: "osm:node/201",
      name: "Atração 201",
      kind: "museum",
      latitude: 41.15,
      longitude: -8.61,
      distanceM: 0,
      area: "Porto",
      baseId: "porto",
      source: "osm",
    };
    const day4: Day = {
      n: 4,
      type: "travel",
      base: "porto",
      title: "Para o Porto",
      summary: "",
      items: [{ slot: "afternoon", placeId: p201.id, title: p201.name, note: "", walkMinFromPrev: null, price: null, role: "secondary" }],
    };
    const m = model({
      days: [{ n: 5, type: "normal", title: "Porto", summary: "", items: [I("morning", 201, "anchor"), I("afternoon", 202, "secondary")] }],
    });
    const out = await gen({ frame, planned, existing: { days: [day4], places: [p201] }, model: m });

    expect(out.days.map((d) => [d.n, d.base])).toEqual([[5, "porto"]]);
    const ids = placed(out.days[0]).map((it) => it.placeId);
    expect(ids).not.toContain("osm:node/201");
    expect(ids).toContain("osm:node/202");
    expect(ids.length).toBeGreaterThanOrEqual(2);
    // o prompt não oferece o lugar já usado e avisa o que já foi feito
    const prompt = JSON.stringify(m.doGenerateCalls[0].prompt);
    expect(prompt).not.toMatch(/P\d+ \| Atração 201/);
    expect(prompt).toContain("já usados nos dias anteriores (NÃO repita em nenhum dia deste bloco): Atração 201");
    // dormiu no Porto na noite do dia 4 (dia que fica): café no hotel
    expect(out.days[0].items[0]).toMatchObject({ title: "Café da manhã no hotel", role: "meal" });
    // catálogo completo: o existente (sem duplicar) + os novos
    expect(out.places.filter((p) => p.id === p201.id)).toEqual([p201]);
    expect(out.places.some((p) => p.id === "osm:node/202")).toBe(true);
  });

  it("signal abortado no meio das buscas: rejeita sem chamar o modelo", async () => {
    const ac = new AbortController();
    const inner = fakeFetch();
    const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
      ac.abort();
      return inner(url, init);
    }) as unknown as typeof fetch;
    const m = model();
    await expect(gen({ fetchImpl, model: m, signal: ac.signal })).rejects.toThrow();
    expect(m.doGenerateCalls).toHaveLength(0);
  });
});

describe("buildTrip em inglês", () => {
  const enFrame = () => approved({ ...exampleFrame(), lang: "en" });
  const promptOf = (m: MockLanguageModelV4) => JSON.stringify(m.doGenerateCalls[0].prompt);

  it("esqueleto em inglês: grava lang, o prompt e as refeições em inglês", async () => {
    const m = model();
    const trip = await run({ frame: enFrame(), model: m });
    expect(trip.lang).toBe("en");
    const prompt = promptOf(m);
    expect(prompt).toContain("Build the itinerary");
    expect(prompt).toContain("Texts in English");
    for (const pt of ["Monte o roteiro", "Dossiê do viajante", "Regras de curadoria", "Textos em português"]) expect(prompt).not.toContain(pt);
    expect(trip.days[1].items[0]).toMatchObject({ title: BREAKFAST_TITLES.en, role: "meal", placeId: null });
    const mealNotes = trip.days.flatMap((d) => d.items.filter((it) => it.role === "meal").map((it) => `${it.title} ${it.note}`)).join(" ");
    expect(mealNotes).not.toMatch(/Incluso|por conta de vocês|min a pé|Livre perto/);
  });

  it("em inglês: o check-in e a regra do prompt saem em inglês", async () => {
    const m = model();
    const trip = await run({ frame: enFrame(), model: m });
    const checkIn = trip.days.flatMap((d) => d.items).find((it) => it.role === "lodging")!;
    expect(checkIn.title).toMatch(/^Check-in: /);
    expect(checkIn.note).toMatch(/^Staying in /);
    expect(promptOf(m)).toContain("Don't write the hotel's name or mention check-in in the texts: the code handles the lodging.");
  });

  it("esqueleto sem lang (português, ou cliente antigo): nada muda", async () => {
    const m = model();
    const trip = await run({ model: m });
    expect("lang" in trip).toBe(false);
    expect(promptOf(m)).toContain("Monte o roteiro");
    expect(trip.days[1].items[0]).toMatchObject({ title: "Café da manhã no hotel" });
  });

  it("isBreakfastTitle reconhece os dois idiomas", () => {
    expect(isBreakfastTitle("Café da manhã no hotel")).toBe(true);
    expect(isBreakfastTitle(BREAKFAST_TITLES.en)).toBe(true);
    expect(isBreakfastTitle("Almoço")).toBe(false);
  });
});

describe("descrições do PlanSchema", () => {
  it("todas têm tradução para o inglês", async () => {
    const { asSchema } = await import("ai");
    const { untranslated } = await import("@/lib/i18n/schema");
    const { PlanSchema } = await import("../schema");
    expect(await untranslated(asSchema(PlanSchema))).toEqual([]);
  });
});
