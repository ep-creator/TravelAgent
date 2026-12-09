import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import flightsFixture from "@/lib/sources/__fixtures__/google_flights.json";
import hotelsFixture from "@/lib/sources/__fixtures__/google_hotels.json";
import parkingFixture from "@/lib/sources/__fixtures__/google_hotels_parking.json";
import directionsFixture from "@/lib/sources/__fixtures__/google_maps_directions.json";
import { resetServerHealth } from "@/lib/tools/places";
import type { TravelerProfile } from "@/lib/profile";
import type { Stay } from "@/lib/sources/stays";
import { adjustFrame, approveFrame, FrameChangeError, FrameChangeSchema, type FrameChange } from "./adjust";
import { frameBudget } from "./budget";
import type { FramePlan } from "./rules";
import { TripFrameSchema, type Base, type TripFrame } from "./schema";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const result = (obj: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(obj) }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage,
  warnings: [],
});

const profile: TravelerProfile = {
  destination: { name: "Japão", country: "Japão", latitude: 36.2, longitude: 138.25, kind: "country" },
  origin: "Recife",
  when: { startDate: "2026-11-10", endDate: "2026-11-20" },
  party: { type: "couple", size: 2 },
  pacing: "balanced",
  budget: { level: "moderate" },
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "if-worth",
  inferred: [],
};

const stay = (name: string, low: number, high = low): Stay => ({ name, nightly: { low, high }, amenities: ["wifi"], breakfast: false, source: "google" });

const mkBase = (id: string, name: string, latitude: number, longitude: number, nights: number, areas: Base["areas"]): Base => ({
  id,
  name,
  latitude,
  longitude,
  nights,
  why: `Por que ${name}`,
  anchors: ["A", "B"],
  dayTrips: [],
  areas,
  chosenArea: 0,
  chosenStay: 0,
});

/** Japão: Recife → Tóquio (5) → Quioto (5) → Recife, 11 dias, 2 adultos. */
function japanFrame(): TripFrame {
  const frame: TripFrame = {
    version: 3,
    status: "draft",
    currency: "BRL",
    people: { adults: 2, children: 0, childrenAges: [] },
    dates: { start: "2026-11-10", end: "2026-11-20", example: false },
    iata: { from: "REC", to: "NRT" },
    bases: [
      mkBase("toquio", "Tóquio", 35.68, 139.76, 5, [
        { name: "Shinjuku", latitude: 35.69, longitude: 139.7, why: "metrô", stays: [stay("Hotel Gracery", 700), stay("Keio Plaza", 1200)] },
        { name: "Asakusa", latitude: 35.71, longitude: 139.79, why: "tradicional", stays: [] },
      ]),
      mkBase("quioto", "Quioto", 35.01, 135.77, 5, [
        { name: "Gion", latitude: 35.0, longitude: 135.78, why: "templos", stays: [stay("Ryokan Gion", 900)] },
      ]),
    ],
    legs: [
      { from: "Recife", to: "Tóquio", mode: "flight", source: "estimate" },
      { from: "Tóquio", to: "Quioto", mode: "train", durationMin: 140, costPerPerson: { low: 300, high: 400 }, source: "estimate" },
      { from: "Quioto", to: "Recife", mode: "flight", source: "estimate" },
    ],
    flights: {
      options: [
        { label: "cheapest", price: { low: 9000, high: 9000 }, airlines: ["Ethiopian"], stops: 2, durationMin: 2000, source: "google" },
        { label: "best", price: { low: 12000, high: 12000 }, airlines: ["Emirates"], stops: 1, durationMin: 1600, source: "google" },
      ],
      chosen: 1,
      searchUrl: "https://www.google.com/travel/flights",
      source: "google",
    },
    car: { perBase: { toquio: { use: false, why: "metrô" }, quioto: { use: false, why: "ônibus" } } },
    estimates: {
      foodPerDayPerPerson: { low: 150, high: 250 },
      localTransportPerDayPerPerson: { low: 40, high: 80 },
      carPerDay: { low: 300, high: 450 },
      nightly: { low: 600, high: 900 },
    },
    budget: { lines: [], total: { low: 0, high: 0 } },
    notes: [],
  };
  return { ...frame, budget: frameBudget(frame, profile) };
}

const osm = { elements: [{ type: "node", id: 1, lat: 35.68, lon: 139.76, tags: { name: "Hotel Sakura", tourism: "hotel" } }] };

function fakeFetch(hotels: unknown = hotelsFixture) {
  const calls: string[] = [];
  const f = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("serpapi.com")) {
      const engine = new URL(url).searchParams.get("engine");
      const body = engine === "google_flights" ? flightsFixture : engine === "google_hotels" ? hotels : directionsFixture;
      return new Response(JSON.stringify(body), { status: 200 });
    }
    return new Response(JSON.stringify(osm), { status: 200 });
  });
  return Object.assign(f as unknown as typeof fetch, { calls });
}
const overpassCalls = (calls: string[]) => calls.filter((u) => !u.includes("serpapi.com"));
const serp = (calls: string[], engine: string) => calls.filter((u) => u.includes("serpapi.com") && u.includes(`engine=${engine}`)).map((u) => new URL(u).searchParams);

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "adjust-test-"));
  savedKey = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  resetServerHealth();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** Modelo que falha se for chamado. */
const noModel = () => new MockLanguageModelV4({ doGenerate: async () => Promise.reject(new Error("o modelo não devia ser chamado")) });

const run = (
  change: FrameChange,
  o: { frame?: TripFrame; profile?: TravelerProfile; model?: MockLanguageModelV4; fetchImpl?: typeof fetch } = {},
) =>
  adjustFrame(o.frame ?? japanFrame(), change, {
    profile: o.profile ?? profile,
    userTexts: ["quero comer bem"],
    model: o.model ?? noModel(),
    fetchImpl: o.fetchImpl ?? fakeFetch(),
    now: new Date("2026-10-07T12:00:00Z"),
    cacheDir: join(dir, "cache"),
    usageFile: join(dir, "usage.json"),
  });

const nightsOf = (f: TripFrame) => f.bases.map((b) => b.nights);

describe("FrameChangeSchema", () => {
  it("aceita os 10 tipos com os campos do spec", () => {
    const changes = [
      { kind: "nights", base: "Tóquio", nights: 3 },
      { kind: "removeBase", base: "quioto" },
      { kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" },
      { kind: "chooseArea", base: "toquio", area: 1 },
      { kind: "chooseStay", base: "toquio", area: 0, stay: 1 },
      { kind: "stayType", type: "apartment" },
      { kind: "car", base: "Quioto", use: true },
      { kind: "chooseFlight", option: "cheapest" },
      { kind: "chooseFlight", option: 0 },
      { kind: "dates", start: "2026-12-01", end: "2026-12-08" },
      { kind: "cheaper" },
      { kind: "custom", instruction: "Trocar bairro de Tóquio para Shibuya e incluir bate-volta a Nikko" },
    ];
    for (const c of changes) expect(() => FrameChangeSchema.parse(c)).not.toThrow();
    expect(() => FrameChangeSchema.parse({ kind: "chooseFlight", option: "middle" })).toThrow();
  });
});

describe("adjustFrame: só contas", () => {
  it("chooseStay com índice válido: muda a estadia, não busca nada e a versão cresce", async () => {
    const fetchImpl = fakeFetch();
    const before = japanFrame();
    const frame = await run({ kind: "chooseStay", base: "Tóquio", area: 0, stay: 1 }, { fetchImpl });
    expect(frame.bases[0].chosenStay).toBe(1);
    expect(fetchImpl.calls).toHaveLength(0);
    expect(frame.version).toBe(before.version + 1);
    expect(frame.status).toBe("draft");
    // o orçamento é refeito: Keio Plaza é mais cara que Hotel Gracery
    expect(frame.budget.total.low).toBe(before.budget.total.low + 5 * 500);
    expect(() => TripFrameSchema.parse(frame)).not.toThrow();
  });

  it("chooseStay com índice inexistente: FrameChangeError citando as opções", async () => {
    const err = await run({ kind: "chooseStay", base: "Tóquio", area: 0, stay: 7 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toContain("Hotel Gracery");
    expect((err as Error).message).toContain("Keio Plaza");
    const area = await run({ kind: "chooseStay", base: "Tóquio", area: 5, stay: 0 }).catch((e: unknown) => e);
    expect(area).toBeInstanceOf(FrameChangeError);
    expect((area as Error).message).toContain("Shinjuku");
    expect((area as Error).message).toContain("Asakusa");
  });

  it("nights: Tóquio 3 num 5 + 5 de 11 dias → Quioto fica com 7", async () => {
    const frame = await run({ kind: "nights", base: "Tóquio", nights: 3 });
    expect(nightsOf(frame)).toEqual([3, 7]);
    expect(frame.dates).toEqual(japanFrame().dates);
  });

  it("nights que não cabem nem com as outras em 1: FrameChangeError", async () => {
    await expect(run({ kind: "nights", base: "Tóquio", nights: 10 })).rejects.toBeInstanceOf(FrameChangeError);
    const frame = await run({ kind: "nights", base: "Tóquio", nights: 9 });
    expect(nightsOf(frame)).toEqual([9, 1]);
  });

  it("base pelo nome sem acento, sem maiúsculas, ou pelo id", async () => {
    for (const ref of ["Quioto", "quioto", "QUIOTO"]) {
      const frame = await run({ kind: "nights", base: ref, nights: 4 });
      expect(nightsOf(frame)).toEqual([6, 4]);
    }
    expect(nightsOf(await run({ kind: "nights", base: "toquio", nights: 4 }))).toEqual([4, 6]);
    expect(nightsOf(await run({ kind: "nights", base: "TOQUIO", nights: 4 }))).toEqual([4, 6]);
  });

  it("base inexistente: FrameChangeError com as bases válidas", async () => {
    const err = await run({ kind: "nights", base: "Nagoya", nights: 2 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toBe("Não achei a base 'Nagoya'. Bases: Tóquio, Quioto.");
  });

  it("car com driving: no → FrameChangeError", async () => {
    const err = await run({ kind: "car", base: "Quioto", use: true }, { profile: { ...profile, driving: "no" } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toBe("A pessoa disse que ninguém vai dirigir; confirme antes de pôr carro.");
  });

  it("car liga o carro na base e entra no orçamento", async () => {
    const frame = await run({ kind: "car", base: "Quioto", use: true });
    expect(frame.car.perBase.quioto.use).toBe(true);
    expect(frame.budget.lines.find((l) => l.key === "car")?.range).toEqual({ low: 1500, high: 2250 });
  });

  it("chooseFlight aceita o índice ou o label", async () => {
    expect((await run({ kind: "chooseFlight", option: "cheapest" })).flights.chosen).toBe(0);
    expect((await run({ kind: "chooseFlight", option: 0 })).flights.chosen).toBe(0);
    const err = await run({ kind: "chooseFlight", option: 4 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toContain("0 mais barato");
    expect((err as Error).message).toContain("1 melhor");
    expect((err as Error).message).not.toMatch(/cheapest|best/);
  });

  it("chooseArea num bairro com estadias: não busca", async () => {
    const one = japanFrame();
    one.bases[0].areas[1].stays = [stay("Asakusa Inn", 500)];
    const fetchImpl = fakeFetch();
    const frame = await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { frame: one, fetchImpl });
    expect(frame.bases[0].chosenArea).toBe(1);
    expect(frame.bases[0].chosenStay).toBe(0);
    expect(fetchImpl.calls).toHaveLength(0);
  });
});

describe("adjustFrame: com busca", () => {
  it("chooseArea numa base com carro (sem regras): pede estacionamento perto, o que consulta o Overpass", async () => {
    const frame0 = japanFrame();
    frame0.car = { perBase: { ...frame0.car.perBase, toquio: { use: true, why: "serra" } } };
    const fetchImpl = fakeFetch(parkingFixture);
    const frame = await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { frame: frame0, fetchImpl });
    // "nearby" só existe por causa do carro da base: uma consulta de estacionamento público
    expect(overpassCalls(fetchImpl.calls)).toHaveLength(1);
    // o hotel com vaga própria satisfaz "nearby" e vem na frente
    expect(frame.bases[0].areas[1].stays[0].name).toBe("Hotel Com Vaga");
  });

  it("chooseArea numa base sem carro nem regra: continua o de melhor nota", async () => {
    const fetchImpl = fakeFetch(parkingFixture);
    const frame = await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { fetchImpl });
    expect(frame.bases[0].areas[1].stays[0].name).toBe("Hotel Sem Vaga");
    expect(overpassCalls(fetchImpl.calls)).toHaveLength(0);
  });

  it("chooseArea num bairro sem estadias: busca só esse bairro", async () => {
    const fetchImpl = fakeFetch();
    const frame = await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { fetchImpl });
    const hotels = serp(fetchImpl.calls, "google_hotels");
    expect(hotels).toHaveLength(1);
    expect(hotels[0].get("q")).toBe("Asakusa, Tóquio");
    expect(hotels[0].get("check_in_date")).toBe("2026-11-10");
    expect(hotels[0].get("check_out_date")).toBe("2026-11-15");
    expect(frame.bases[0].chosenArea).toBe(1);
    expect(frame.bases[0].areas[1].stays.length).toBeGreaterThan(0);
    expect(frame.bases[0].chosenStay).toBe(0);
    expect(serp(fetchImpl.calls, "google_flights")).toHaveLength(0);
  });

  it("stayType apartment: refaz a hospedagem de cada base com vacation_rentals=true", async () => {
    const fetchImpl = fakeFetch();
    const frame = await run({ kind: "stayType", type: "apartment" }, { fetchImpl });
    const hotels = serp(fetchImpl.calls, "google_hotels");
    expect(hotels.map((p) => p.get("q")).sort()).toEqual(["Gion, Quioto", "Shinjuku, Tóquio"]);
    expect(hotels.every((p) => p.get("vacation_rentals") === "true")).toBe(true);
    expect(fetchImpl.calls.filter((u) => u.includes("serpapi.com")).every((u) => u.includes("vacation_rentals=true"))).toBe(true);
    expect(serp(fetchImpl.calls, "google_flights")).toHaveLength(0);
    for (const b of frame.bases) {
      expect(b.areas[b.chosenArea].stays[0].source).toBe("google");
      expect(b.chosenStay).toBe(0);
    }
    expect(frame.bases[0].areas[0].stays.map((s) => s.name)).not.toContain("Hotel Gracery");
  });

  it("dates: refaz voo e hospedagem com as datas novas e example: false", async () => {
    const fetchImpl = fakeFetch();
    const example = { ...japanFrame(), dates: { start: "2026-11-10", end: "2026-11-20", example: true }, notes: ["Datas de exemplo (10/11 a 20/11): os preços mudam quando você fixar as datas."] };
    const frame = await run({ kind: "dates", start: "2026-12-01", end: "2026-12-08" }, { frame: example, fetchImpl });
    expect(frame.dates).toEqual({ start: "2026-12-01", end: "2026-12-08", example: false });
    expect(nightsOf(frame).reduce((a, n) => a + n, 0)).toBe(7);
    const flight = serp(fetchImpl.calls, "google_flights");
    expect(flight).toHaveLength(1);
    expect(flight[0].get("outbound_date")).toBe("2026-12-01");
    expect(flight[0].get("return_date")).toBe("2026-12-08");
    const hotels = serp(fetchImpl.calls, "google_hotels");
    expect(hotels).toHaveLength(2);
    const quioto = hotels.find((p) => p.get("q") === "Gion, Quioto")!;
    expect(quioto.get("check_out_date")).toBe("2026-12-08");
    expect(frame.flights.source).toBe("google");
    expect(frame.notes.some((n) => /datas de exemplo/i.test(n))).toBe(false);
    expect(() => TripFrameSchema.parse(frame)).not.toThrow();
  });

  it("dates curtas demais para 2 bases: fica 1 base, e trechos e carro acompanham", async () => {
    const frame = await run({ kind: "dates", start: "2026-12-01", end: "2026-12-02" });
    expect(frame.bases.map((b) => b.id)).toEqual(["toquio"]);
    expect(nightsOf(frame)).toEqual([1]);
    expect(frame.legs.map((l) => `${l.from}>${l.to}`)).toEqual(["Recife>Tóquio", "Tóquio>Recife"]);
    expect(Object.keys(frame.car.perBase)).toEqual(["toquio"]);
    expect(frame.notes.some((n) => n.includes("Quioto"))).toBe(true);
  });

  it("dates com fim antes do início: FrameChangeError", async () => {
    await expect(run({ kind: "dates", start: "2026-12-08", end: "2026-12-01" })).rejects.toBeInstanceOf(FrameChangeError);
  });
});

describe("adjustFrame: estrutura", () => {
  const planBase = (name: string, latitude: number, longitude: number, nights: number) => ({
    name,
    latitude,
    longitude,
    nights,
    why: `Por que ${name}`,
    anchors: ["X"],
    dayTrips: [],
    areas: [{ name: `${name} Centro`, latitude, longitude, why: "central" }],
  });
  const estimates = {
    flightPerPerson: { low: 6000, high: 9000 },
    nightly: { low: 500, high: 800 },
    foodPerDayPerPerson: { low: 150, high: 250 },
    localTransportPerDayPerPerson: { low: 40, high: 80 },
    carPerDay: { low: 300, high: 450 },
  };
  const withOsaka: FramePlan = {
    bases: [planBase("Tóquio", 35.68, 139.76, 4), planBase("Quioto", 35.01, 135.77, 4), planBase("Osaka", 34.69, 135.5, 2)],
    legs: [
      { from: "Recife", to: "Tóquio", mode: "flight", why: "voo", costPerPerson: { low: 0, high: 0 } },
      { from: "Tóquio", to: "Quioto", mode: "train", why: "shinkansen", costPerPerson: { low: 300, high: 400 } },
      { from: "Quioto", to: "Osaka", mode: "train", why: "perto", costPerPerson: { low: 30, high: 50 } },
      { from: "Osaka", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 0, high: 0 } },
    ],
    car: [
      { base: "Tóquio", use: false, why: "metrô" },
      { base: "Quioto", use: false, why: "ônibus" },
      { base: "Osaka", use: false, why: "metrô" },
    ],
    iata: { from: "REC", to: "KIX" },
    estimates,
  };

  it("addBase: chama a planejadora, mantém as bases existentes e busca só a nova", async () => {
    const fetchImpl = fakeFetch();
    const model = new MockLanguageModelV4({ doGenerate: [result(withOsaka)] });
    const before = japanFrame();
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model, fetchImpl });
    expect(frame.bases.map((b) => b.id)).toEqual(["toquio", "quioto", "osaka"]);
    expect(nightsOf(frame)).toEqual([4, 4, 2]);
    // as existentes mantêm bairros, estadias e escolhas
    expect(frame.bases[0].areas).toEqual(before.bases[0].areas);
    expect(frame.bases[1].areas).toEqual(before.bases[1].areas);
    expect(frame.bases[0].chosenStay).toBe(0);
    // só a nova é buscada; o voo não (as datas não mudaram)
    const hotels = serp(fetchImpl.calls, "google_hotels");
    expect(hotels.map((p) => p.get("q"))).toEqual(["Osaka Centro, Osaka"]);
    expect(hotels[0].get("check_in_date")).toBe("2026-11-18");
    expect(hotels[0].get("check_out_date")).toBe("2026-11-20");
    expect(serp(fetchImpl.calls, "google_flights")).toHaveLength(0);
    expect(frame.flights).toEqual(before.flights);
    expect(frame.bases[2].areas[0].stays[0].source).toBe("google");
    expect(frame.legs.map((l) => `${l.from}>${l.to}`)).toEqual(["Recife>Tóquio", "Tóquio>Quioto", "Quioto>Osaka", "Osaka>Recife"]);
    expect(frame.legs[1].durationMin).toBe(140); // trecho que já existia mantém a duração
    expect(frame.car.perBase.osaka).toEqual({ use: false, why: "metrô" });
    expect(frame.version).toBe(before.version + 1);
    expect(() => TripFrameSchema.parse(frame)).not.toThrow();
    // o pedido leva o frame atual resumido, o pedido e o dossiê
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("Osaka");
    expect(prompt).toContain("Tóquio (5 noites");
    expect(prompt).toContain("quero comer bem");
  });

  it("addBase com nome que já existe ou after inexistente: FrameChangeError sem chamar o modelo", async () => {
    await expect(run({ kind: "addBase", name: "quioto", nights: 2, after: "Tóquio" })).rejects.toBeInstanceOf(FrameChangeError);
    await expect(run({ kind: "addBase", name: "Osaka", nights: 2, after: "Nagoya" })).rejects.toBeInstanceOf(FrameChangeError);
  });

  it("removeBase: sem modelo; as noites voltam à base anterior e os trechos são refeitos", async () => {
    const three = japanFrame();
    three.bases = [three.bases[0], three.bases[1], { ...mkBase("osaka", "Osaka", 34.69, 135.5, 2, []), chosenStay: null }];
    three.bases[0].nights = 4;
    three.bases[1].nights = 4;
    three.car.perBase.osaka = { use: false, why: "" };
    three.legs = [three.legs[0], three.legs[1], { from: "Quioto", to: "Osaka", mode: "train", source: "estimate" }, { from: "Osaka", to: "Recife", mode: "flight", source: "estimate" }];
    const fetchImpl = fakeFetch();
    const frame = await run({ kind: "removeBase", base: "Quioto" }, { frame: three, fetchImpl });
    expect(frame.bases.map((b) => b.id)).toEqual(["toquio", "osaka"]);
    expect(nightsOf(frame)).toEqual([8, 2]);
    expect(frame.legs.map((l) => `${l.from}>${l.to}:${l.mode}`)).toEqual(["Recife>Tóquio:flight", "Tóquio>Osaka:bus", "Osaka>Recife:flight"]);
    expect(frame.car.perBase).not.toHaveProperty("quioto");
    expect(fetchImpl.calls).toHaveLength(0);
    // a primeira base devolve as noites à seguinte
    const first = await run({ kind: "removeBase", base: "Tóquio" });
    expect(first.bases.map((b) => b.id)).toEqual(["quioto"]);
    expect(nightsOf(first)).toEqual([10]);
    expect(first.legs.map((l) => `${l.from}>${l.to}`)).toEqual(["Recife>Quioto", "Quioto>Recife"]);
  });

  it("removeBase da única base: FrameChangeError", async () => {
    const one = japanFrame();
    one.bases = [{ ...one.bases[0], nights: 10 }];
    await expect(run({ kind: "removeBase", base: "Tóquio" }, { frame: one })).rejects.toBeInstanceOf(FrameChangeError);
  });

  it("cheaper: a planejadora propõe cortes e o código aplica", async () => {
    const fewer: FramePlan = {
      ...withOsaka,
      bases: [planBase("Tóquio", 35.68, 139.76, 3), planBase("Quioto", 35.01, 135.77, 7)],
      legs: [withOsaka.legs[0], withOsaka.legs[1], { ...withOsaka.legs[3], from: "Quioto" }],
      car: withOsaka.car.slice(0, 2),
    };
    const model = new MockLanguageModelV4({ doGenerate: [result(fewer)] });
    const fetchImpl = fakeFetch();
    const before = japanFrame();
    const frame = await run({ kind: "cheaper" }, { model, fetchImpl });
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain("proponha cortes concretos: menos noites em bases caras, bairros mais baratos, voo com escala");
    expect(nightsOf(frame)).toEqual([3, 7]);
    expect(frame.flights.options[frame.flights.chosen].label).toBe("cheapest");
    expect(frame.bases[0].areas).toEqual(before.bases[0].areas);
    expect(fetchImpl.calls).toHaveLength(0);
    expect(frame.budget.total.high).toBeLessThan(before.budget.total.high);
  });

  it("addBase com carro na base nova: pede estacionamento com o id da base (auto-parking-osaka)", async () => {
    const withCar = { ...withOsaka, car: [...withOsaka.car.slice(0, 2), { base: "Osaka", use: true, why: "bate-voltas" }] };
    const model = () => new MockLanguageModelV4({ doGenerate: [result(withCar)] });
    const f1 = fakeFetch(parkingFixture);
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model: model(), fetchImpl: f1 });
    expect(frame.bases[2].id).toBe("osaka");
    expect(frame.car.perBase.osaka.use).toBe(true);
    expect(overpassCalls(f1.calls)).toHaveLength(1);
    // desligar a regra automática da base "osaka" cancela o pedido: o id usado é o mesmo da base criada
    const f2 = fakeFetch(parkingFixture);
    await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model: model(), fetchImpl: f2, profile: { ...profile, rulesOff: ["auto-parking-osaka"] } });
    expect(overpassCalls(f2.calls)).toHaveLength(0);
  });

  it("custom: o carro que a planejadora decide agora vale para a busca (liga e desliga)", async () => {
    const shibuya = (use: boolean): FramePlan => ({
      bases: [
        { ...planBase("Tóquio", 35.68, 139.76, 5), areas: [{ name: "Shibuya", latitude: 35.659, longitude: 139.7, why: "metrô" }] },
        planBase("Quioto", 35.01, 135.77, 5),
      ],
      legs: [
        { from: "Recife", to: "Tóquio", mode: "flight", why: "voo", costPerPerson: { low: 0, high: 0 } },
        { from: "Tóquio", to: "Quioto", mode: "train", why: "trem", costPerPerson: { low: 300, high: 400 } },
        { from: "Quioto", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 0, high: 0 } },
      ],
      car: [
        { base: "Tóquio", use, why: "decisão nova" },
        { base: "Quioto", use: false, why: "ônibus" },
      ],
      iata: { from: "REC", to: "NRT" },
      estimates,
    });
    const instruction = "Prefiro ficar em Shibuya";
    // o frame diz sem carro; a planejadora liga: a busca pede estacionamento
    const on = fakeFetch(parkingFixture);
    const f1 = await run({ kind: "custom", instruction }, { model: new MockLanguageModelV4({ doGenerate: [result(shibuya(true))] }), fetchImpl: on });
    expect(f1.car.perBase.toquio.use).toBe(true);
    expect(overpassCalls(on.calls)).toHaveLength(1);
    // o frame diz com carro; a planejadora desliga: a busca não pede
    const before = japanFrame();
    before.car = { perBase: { ...before.car.perBase, toquio: { use: true, why: "antigo" } } };
    const off = fakeFetch(parkingFixture);
    const f2 = await run({ kind: "custom", instruction }, { frame: before, model: new MockLanguageModelV4({ doGenerate: [result(shibuya(false))] }), fetchImpl: off });
    expect(f2.car.perBase.toquio.use).toBe(false);
    expect(overpassCalls(off.calls)).toHaveLength(0);
  });

  it("custom: inclui bairro novo com busca de hospedagem, atualiza bate-voltas e troca trecho", async () => {
    const customPlan: FramePlan = {
      bases: [
        {
          ...planBase("Tóquio", 35.68, 139.76, 5),
          anchors: ["Senso-ji", "Meiji Jingu"],
          dayTrips: ["Nikko"],
          areas: [{ name: "Shibuya", latitude: 35.659, longitude: 139.7, why: "vida noturna e metrô" }],
        },
        planBase("Quioto", 35.01, 135.77, 5),
      ],
      legs: [
        { from: "Recife", to: "Tóquio", mode: "flight", why: "voo", costPerPerson: { low: 0, high: 0 } },
        { from: "Tóquio", to: "Quioto", mode: "bus", why: "ônibus noturno mais econômico", costPerPerson: { low: 120, high: 180 } },
        { from: "Quioto", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 0, high: 0 } },
      ],
      car: [
        { base: "Tóquio", use: false, why: "metrô" },
        { base: "Quioto", use: false, why: "ônibus" },
      ],
      iata: { from: "REC", to: "NRT" },
      estimates,
    };
    const fetchImpl = fakeFetch();
    const model = new MockLanguageModelV4({ doGenerate: [result(customPlan)] });
    const frame = await run(
      { kind: "custom", instruction: "Prefiro ficar em Shibuya, incluir bate-volta para Nikko e ir de ônibus para Quioto" },
      { model, fetchImpl },
    );
    expect(frame.bases[0].areas[0].name).toBe("Shibuya");
    expect(frame.bases[0].chosenArea).toBe(0);
    expect(frame.bases[0].areas[0].stays[0].source).toBe("google");
    expect(frame.bases[0].dayTrips).toEqual(["Nikko"]);
    expect(frame.bases[0].anchors).toEqual(["Senso-ji", "Meiji Jingu"]);
    expect(frame.legs[1].mode).toBe("bus");
    const hotels = serp(fetchImpl.calls, "google_hotels");
    expect(hotels.map((p) => p.get("q")).sort()).toEqual(["Quioto Centro, Quioto", "Shibuya, Tóquio"]);
  });

  /** Tóquio (3) → Quioto (4) → Tóquio (3), 11 dias; a 2ª Tóquio escolheu Asakusa e a 2ª estadia. */
  function repeatFrame(): TripFrame {
    const f = japanFrame();
    const tokyo = f.bases[0];
    const second: Base = {
      ...tokyo,
      id: "toquio-2",
      nights: 3,
      areas: [tokyo.areas[0], { ...tokyo.areas[1], stays: [stay("Asakusa Inn", 500), stay("Asakusa View", 650)] }],
      chosenArea: 1,
      chosenStay: 1,
    };
    f.bases = [{ ...tokyo, nights: 3 }, { ...f.bases[1], nights: 4 }, second];
    f.legs = [
      { from: "Recife", to: "Tóquio", mode: "flight", source: "estimate" },
      { from: "Tóquio", to: "Quioto", mode: "train", durationMin: 140, source: "estimate" },
      { from: "Quioto", to: "Tóquio", mode: "train", durationMin: 140, source: "estimate" },
      { from: "Tóquio", to: "Recife", mode: "flight", source: "estimate" },
    ];
    f.car.perBase["toquio-2"] = { use: false, why: "metrô" };
    return { ...f, budget: frameBudget(f, profile) };
  }

  it("cidade repetida, dates: cada base casa com a sua, na ordem", async () => {
    const before = repeatFrame();
    const fetchImpl = fakeFetch();
    const frame = await run({ kind: "dates", start: "2026-12-01", end: "2026-12-11" }, { frame: before, fetchImpl });
    expect(frame.bases.map((b) => b.id)).toEqual(["toquio", "quioto", "toquio-2"]);
    expect(nightsOf(frame)).toEqual([3, 4, 3]);
    expect(frame.bases[2].chosenArea).toBe(1);
    expect(serp(fetchImpl.calls, "google_hotels").map((p) => p.get("q")).sort()).toEqual(["Asakusa, Tóquio", "Gion, Quioto", "Shinjuku, Tóquio"]);
  });

  it("cidade repetida, addBase: a 2ª Tóquio mantém as escolhas e o id toquio-2", async () => {
    const before = repeatFrame();
    const plan: FramePlan = {
      ...withOsaka,
      bases: [planBase("Tóquio", 35.68, 139.76, 3), planBase("Quioto", 35.01, 135.77, 3), planBase("Tóquio", 35.68, 139.76, 2), planBase("Osaka", 34.69, 135.5, 2)],
      legs: [
        withOsaka.legs[0],
        withOsaka.legs[1],
        { from: "Quioto", to: "Tóquio", mode: "train", why: "volta", costPerPerson: { low: 300, high: 400 } },
        { from: "Tóquio", to: "Osaka", mode: "train", why: "shinkansen", costPerPerson: { low: 300, high: 400 } },
        withOsaka.legs[3],
      ],
    };
    const fetchImpl = fakeFetch();
    const model = new MockLanguageModelV4({ doGenerate: [result(plan)] });
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "toquio-2" }, { frame: before, model, fetchImpl });
    expect(frame.bases.map((b) => b.id)).toEqual(["toquio", "quioto", "toquio-2", "osaka"]);
    expect(frame.bases[2].areas).toEqual(before.bases[2].areas);
    expect(frame.bases[2].chosenArea).toBe(1);
    expect(frame.bases[2].chosenStay).toBe(1);
    expect(frame.bases[0].chosenArea).toBe(0);
    expect(serp(fetchImpl.calls, "google_hotels").map((p) => p.get("q"))).toEqual(["Osaka Centro, Osaka"]);
  });

  it("cidade repetida, removeBase: a outra Tóquio continua com o seu id e escolhas", async () => {
    const frame = await run({ kind: "removeBase", base: "toquio" }, { frame: repeatFrame() });
    expect(frame.bases.map((b) => b.id)).toEqual(["quioto", "toquio-2"]);
    expect(nightsOf(frame)).toEqual([7, 3]);
    expect(frame.bases[1].chosenStay).toBe(1);
  });

  it("a planejadora renomeia a base (Kyoto a 2 km de Quioto): mantém nome, id e escolhas", async () => {
    const renamed: FramePlan = {
      ...withOsaka,
      bases: [withOsaka.bases[0], planBase("Kyoto", 35.02, 135.76, 4), withOsaka.bases[2]],
      legs: [withOsaka.legs[0], { ...withOsaka.legs[1], to: "Kyoto" }, { ...withOsaka.legs[2], from: "Kyoto" }, withOsaka.legs[3]],
      car: [withOsaka.car[0], { base: "Kyoto", use: false, why: "ônibus" }, withOsaka.car[2]],
    };
    const before = japanFrame();
    const fetchImpl = fakeFetch();
    const model = new MockLanguageModelV4({ doGenerate: [result(renamed)] });
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model, fetchImpl });
    expect(frame.bases.map((b) => `${b.id}:${b.name}`)).toEqual(["toquio:Tóquio", "quioto:Quioto", "osaka:Osaka"]);
    expect(frame.bases[1].areas).toEqual(before.bases[1].areas);
    expect(serp(fetchImpl.calls, "google_hotels").map((p) => p.get("q"))).toEqual(["Osaka Centro, Osaka"]);
    expect(frame.legs.map((l) => `${l.from}>${l.to}`)).toEqual(["Recife>Tóquio", "Tóquio>Quioto", "Quioto>Osaka", "Osaka>Recife"]);
    expect(frame.legs[1].durationMin).toBe(140);
    expect(Object.keys(frame.car.perBase)).toEqual(["toquio", "quioto", "osaka"]);
  });

  it("a planejadora renomeia a base para um nome cujo slug é o id antigo: mantém a base", async () => {
    const renamed: FramePlan = {
      ...withOsaka,
      bases: [withOsaka.bases[0], planBase("QUIOTO.", 35.5, 136.5, 4), withOsaka.bases[2]],
      legs: [withOsaka.legs[0], { ...withOsaka.legs[1], to: "QUIOTO." }, { ...withOsaka.legs[2], from: "QUIOTO." }, withOsaka.legs[3]],
    };
    const fetchImpl = fakeFetch();
    const model = new MockLanguageModelV4({ doGenerate: [result(renamed)] });
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model, fetchImpl });
    expect(frame.bases.map((b) => `${b.id}:${b.name}`)).toEqual(["toquio:Tóquio", "quioto:Quioto", "osaka:Osaka"]);
    expect(serp(fetchImpl.calls, "google_hotels")).toHaveLength(1);
  });

  it("addBase: as noites pedidas valem para a base nova, mesmo que a planejadora mande outras", async () => {
    const off: FramePlan = { ...withOsaka, bases: [planBase("Tóquio", 35.68, 139.76, 4), planBase("Quioto", 35.01, 135.77, 3), planBase("Osaka", 34.69, 135.5, 3)] };
    const fetchImpl = fakeFetch();
    const model = new MockLanguageModelV4({ doGenerate: [result(off)] });
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model, fetchImpl });
    expect(nightsOf(frame)).toEqual([4, 4, 2]);
    const hotel = serp(fetchImpl.calls, "google_hotels")[0];
    expect(hotel.get("check_in_date")).toBe("2026-11-18");
    expect(hotel.get("check_out_date")).toBe("2026-11-20");
  });

  it("addBase fora da posição pedida: avisa nas notas", async () => {
    const first: FramePlan = {
      ...withOsaka,
      bases: [planBase("Osaka", 34.69, 135.5, 2), planBase("Tóquio", 35.68, 139.76, 4), planBase("Quioto", 35.01, 135.77, 4)],
      legs: [
        { ...withOsaka.legs[0], to: "Osaka" },
        { from: "Osaka", to: "Tóquio", mode: "train", why: "shinkansen", costPerPerson: { low: 300, high: 400 } },
        withOsaka.legs[1],
        { ...withOsaka.legs[3], from: "Quioto" },
      ],
    };
    const model = new MockLanguageModelV4({ doGenerate: [result(first)] });
    const frame = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model });
    expect(frame.bases.map((b) => b.id)).toEqual(["osaka", "toquio", "quioto"]);
    expect(frame.notes.some((n) => n.includes("Osaka") && n.includes("depois de Quioto"))).toBe(true);
  });
});

describe("adjustFrame: correções", () => {
  it("dates: data inexistente → FrameChangeError", async () => {
    const err = await run({ kind: "dates", start: "2026-02-31", end: "2027-03-05" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toContain("2026-02-31");
  });

  it("dates: ida no passado (pelo now) → FrameChangeError", async () => {
    const err = await run({ kind: "dates", start: "2026-10-01", end: "2026-10-10" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toMatch(/já passou/);
  });

  it("removeBase da única base: a mensagem não cita nome de API", async () => {
    const one = japanFrame();
    one.bases = [{ ...one.bases[0], nights: 10 }];
    const err = await run({ kind: "removeBase", base: "Tóquio" }, { frame: one }).catch((e: unknown) => e);
    expect((err as Error).message).toContain("acrescente outra base antes");
    expect((err as Error).message).not.toContain("addBase");
  });

  it("chooseStay num bairro sem estadias: 'nenhuma ainda' e sugere escolher o bairro", async () => {
    const err = await run({ kind: "chooseStay", base: "Tóquio", area: 1, stay: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toContain("nenhuma ainda");
    expect((err as Error).message).toContain("escolha o bairro para eu buscar");
  });

  it('pelo nome: "Escolho Hotel Y (Gion) em Quioto" → chooseStay aplica o hotel certo', async () => {
    const f = japanFrame();
    f.bases[1].areas[0].stays = [stay("Ryokan Gion", 900), stay("Hotel Y", 800)];
    const change = FrameChangeSchema.parse({ kind: "chooseStay", base: "Quioto", area: "Gion", stay: "Hotel Y" });
    const frame = await run(change, { frame: f });
    expect(frame.bases[1].chosenArea).toBe(0);
    expect(frame.bases[1].chosenStay).toBe(1);
    expect(frame.bases[1].areas[0].stays[1].name).toBe("Hotel Y");
  });

  it("chooseArea e chooseStay pelo nome, sem acento nem maiúsculas", async () => {
    const f = japanFrame();
    f.bases[0].areas[1].stays = [stay("Asakusa Inn", 500), stay("Café Hostel", 300)];
    const area = await run({ kind: "chooseArea", base: "Tóquio", area: "ASAKUSA" }, { frame: f });
    expect(area.bases[0].chosenArea).toBe(1);
    const s = await run({ kind: "chooseStay", base: "toquio", area: "asakusa", stay: "cafe hostel" }, { frame: f });
    expect(s.bases[0].chosenArea).toBe(1);
    expect(s.bases[0].chosenStay).toBe(1);
  });

  it("nome de bairro ou de estadia que não existe: FrameChangeError citando as opções", async () => {
    const area = await run({ kind: "chooseArea", base: "Tóquio", area: "Ginza" }).catch((e: unknown) => e);
    expect(area).toBeInstanceOf(FrameChangeError);
    expect((area as Error).message).toContain("Ginza");
    expect((area as Error).message).toContain("0 Shinjuku, 1 Asakusa");
    const s = await run({ kind: "chooseStay", base: "Tóquio", area: "Shinjuku", stay: "Park Hyatt" }).catch((e: unknown) => e);
    expect(s).toBeInstanceOf(FrameChangeError);
    expect((s as Error).message).toContain("Park Hyatt");
    expect((s as Error).message).toContain("0 Hotel Gracery, 1 Keio Plaza");
  });

  it("chooseArea no bairro já escolhido não zera a estadia", async () => {
    const f = japanFrame();
    f.bases[0].chosenStay = 1;
    const frame = await run({ kind: "chooseArea", base: "Tóquio", area: 0 }, { frame: f });
    expect(frame.bases[0].chosenStay).toBe(1);
  });

  it("normalização sem caracteres invisíveis: só escapes \\u0300-\\u036f", async () => {
    const { readFile } = await import("node:fs/promises");
    for (const f of ["rules.ts", "adjust.ts", "build.ts"]) {
      const src = await readFile(join(__dirname, f), "utf8");
      expect(src, f).not.toMatch(/[̀-ͯ]/);
    }
  });
});

describe("approveFrame", () => {
  it("aprova; um ajuste depois volta a rascunho", async () => {
    const approved = approveFrame(japanFrame());
    expect(approved.status).toBe("approved");
    const adjusted = await run({ kind: "chooseFlight", option: "best" }, { frame: approved });
    expect(adjusted.status).toBe("draft");
    expect(adjusted.version).toBe(approved.version + 1);
  });
});
