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
import { SearchBudget } from "@/lib/sources/serpapi";
import type { Stay } from "@/lib/sources/stays";
import { adjustFrame, approveFrame } from "./adjust";
import { FrameChangeSchema, type FrameChange } from "./adjust/change";
import { FrameChangeError } from "./adjust/context";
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
    // só corta noites: os bairros são os que já estavam (bairro novo: ver adjust/cheaper.test.ts)
    const areasOf = (i: number) => japanFrame().bases[i].areas.map(({ name, latitude, longitude, why }) => ({ name, latitude, longitude, why }));
    const fewer: FramePlan = {
      ...withOsaka,
      bases: [
        { ...planBase("Tóquio", 35.68, 139.76, 3), areas: areasOf(0) },
        { ...planBase("Quioto", 35.01, 135.77, 7), areas: areasOf(1) },
      ],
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
    const { readdir, readFile } = await import("node:fs/promises");
    const code = (await readdir(__dirname, { recursive: true })).filter((f) => f.endsWith(".ts") && !f.includes(".test."));
    expect(code).toEqual(expect.arrayContaining(["rules.ts", "adjust.ts", "build.ts"]));
    for (const f of code) {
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

describe("adjustFrame: o que cada ajuste mantém e avisa", () => {
  const msg = (change: FrameChange, o: Parameters<typeof run>[1] = {}) => run(change, o).then(
    () => "sem erro",
    (e: unknown) => (e instanceof FrameChangeError ? (e as Error).message : `outro erro: ${e}`),
  );
  /** Responde às buscas com este corpo ou código, e anota os pedidos. */
  const answering = (reply: (url: URL, n: number) => Response) => {
    const calls: string[] = [];
    const f = async (input: string | URL | Request) => {
      calls.push(String(input));
      return reply(new URL(String(input)), calls.length);
    };
    return Object.assign(f as unknown as typeof fetch, { calls });
  };
  const nothing = () => answering((u) => new Response(u.hostname === "serpapi.com" ? "{}" : JSON.stringify({ elements: [] })));
  const noQuota = () => answering((u) => (u.hostname === "serpapi.com" ? new Response("{}", { status: 429 }) : new Response(JSON.stringify(osm))));

  type PlanBase = FramePlan["bases"][number];
  /** O plano que repete o esqueleto, com as mudanças pedidas por base e bases novas no fim. */
  const planOf = (f: TripFrame, patch: Record<string, Partial<PlanBase>> = {}, extra: PlanBase[] = []): FramePlan => {
    const bases = [
      ...f.bases.map((b) => ({
        name: b.name, latitude: b.latitude, longitude: b.longitude, nights: b.nights, why: "novo", anchors: ["X"], dayTrips: [],
        areas: b.areas.map(({ name, latitude, longitude, why }) => ({ name, latitude, longitude, why })),
        ...patch[b.id],
      })),
      ...extra,
    ];
    const stops = ["Recife", ...bases.map((b) => b.name), "Recife"];
    return {
      bases,
      legs: stops.slice(1).map((to, i) => ({ from: stops[i], to, mode: "train", why: "trem", costPerPerson: { low: 10, high: 20 } })),
      car: bases.map((b) => ({ base: b.name, use: true, why: "planejadora" })),
      iata: { from: "REC", to: "NRT" },
      estimates: { flightPerPerson: { low: 1, high: 2 }, ...f.estimates },
    };
  };
  const osaka = (o: Partial<PlanBase> = {}): PlanBase => ({
    name: "Osaka", latitude: 34.69, longitude: 135.5, nights: 2, why: "comida", anchors: ["Castelo"], dayTrips: [],
    areas: [{ name: "Namba", latitude: 34.67, longitude: 135.5, why: "noite" }], ...o,
  });
  const planner = (plan: FramePlan) => new MockLanguageModelV4({ doGenerate: [result(plan)] });
  const promptOf = (m: MockLanguageModelV4) => JSON.stringify(m.doGenerateCalls[0].prompt);
  const queries = (calls: string[]) => serp(calls, "google_hotels").map((p) => p.get("q"));

  it("diz o limite de noites e o total da única base, no idioma do esqueleto", async () => {
    expect(await msg({ kind: "nights", base: "Tóquio", nights: 10 })).toBe("Tóquio pode ter no máximo 9 noites nesta viagem de 11 dias; para mais, mude as datas ou tire uma base.");
    const one = { ...japanFrame(), bases: [{ ...japanFrame().bases[0], nights: 10 }] };
    expect(await msg({ kind: "nights", base: "Tóquio", nights: 3 }, { frame: one })).toBe("Tóquio é a única base e fica com as 10 noites da viagem; para mudar, mude as datas.");
    expect(await msg({ kind: "nights", base: "Tóquio", nights: 3 }, { frame: { ...one, lang: "en" } })).toMatch(/keeps the trip's 10 nights/);
  });

  it("bairro inexistente: pelo índice sem aspas, pelo nome com aspas", async () => {
    expect(await msg({ kind: "chooseArea", base: "Tóquio", area: 5 })).toBe("Não achei o bairro 5 em Tóquio. Bairros: 0 Shinjuku, 1 Asakusa.");
    expect(await msg({ kind: "chooseArea", base: "Tóquio", area: "Ginza" })).toContain("'Ginza'");
  });

  it("base pelo id sem acento nem maiúsculas, quando o id não é o nome", async () => {
    const f = japanFrame();
    f.bases[0] = { ...f.bases[0], id: "toquio-2" };
    expect(nightsOf(await run({ kind: "nights", base: "TÓQUIO-2", nights: 4 }, { frame: f }))).toEqual([4, 6]);
    expect(await msg({ kind: "addBase", name: "Toquio-2", nights: 1, after: "Quioto" }, { frame: f })).toBe("Já existe a base 'Tóquio'. Bases: Tóquio, Quioto.");
  });

  it("voo inexistente: rótulo no idioma, preço em faixa e moeda; sem opções, diz que não há", async () => {
    const f = japanFrame();
    f.flights.options = [{ ...f.flights.options[1], price: { low: 9000, high: 12000 } }];
    expect(await msg({ kind: "chooseFlight", option: "cheapest" }, { frame: f })).toBe("Não achei a opção de voo mais barato. Opções: 0 melhor (9000–12000 BRL).");
    f.flights.options = [];
    expect(await msg({ kind: "chooseFlight", option: 2 }, { frame: f })).toBe("Não achei a opção de voo 2. Opções: nenhuma.");
  });

  it("carro: escreve o motivo do pedido e mantém o antigo quando nada muda", async () => {
    const why = async (use: boolean) => (await run({ kind: "car", base: "Quioto", use })).car.perBase.quioto.why;
    expect(await why(true)).toBe("A pessoa pediu carro aqui.");
    expect(await why(false)).toBe("ônibus");
    const on = await run({ kind: "car", base: "Quioto", use: true });
    expect((await run({ kind: "car", base: "Quioto", use: false }, { frame: on })).car.perBase.quioto.why).toBe("A pessoa preferiu sem carro.");
  });

  it("chooseArea: outro bairro com hotéis volta à 1ª estadia; a busca usa a entrada, o café, o tipo e a moeda da viagem", async () => {
    const f = japanFrame();
    f.bases[0].areas[1].stays = [stay("Asakusa Inn", 500), stay("Asakusa View", 650)];
    f.bases[0].chosenStay = 1;
    expect((await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { frame: f })).bases[0].chosenStay).toBe(0);

    f.bases[1].areas.push({ name: "Arashiyama", latitude: 35.01, longitude: 135.67, why: "bambu", stays: [] });
    const fetchImpl = fakeFetch();
    const next = await run({ kind: "chooseArea", base: "Quioto", area: 1 }, { frame: { ...f, currency: "EUR" }, fetchImpl, profile: { ...profile, lodging: { type: "hostel", breakfast: "required" } } });
    const q = serp(fetchImpl.calls, "google_hotels")[0];
    expect([q.get("check_in_date"), q.get("check_out_date"), q.get("currency"), q.get("q")]).toEqual(["2026-11-15", "2026-11-20", "EUR", "hostel, Arashiyama, Quioto"]);
    expect(next.bases[1].areas[1].stays.every((s) => s.breakfast)).toBe(true);

    const plain = fakeFetch();
    await run({ kind: "chooseArea", base: "Quioto", area: 1 }, { frame: f, fetchImpl: plain, profile: { ...profile, lodging: undefined } });
    expect(queries(plain.calls)).toEqual(["Arashiyama, Quioto"]);
  });

  it("busca sem hotéis: escolhe o bairro e fica sem estadia", async () => {
    const empty = await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { fetchImpl: nothing() });
    expect([empty.bases[0].chosenArea, empty.bases[0].chosenStay]).toEqual([1, null]);
    expect((await run({ kind: "stayType", type: "hostel" }, { fetchImpl: nothing() })).bases.map((b) => b.chosenStay)).toEqual([null, null]);
  });

  it("busca sem cota: hotéis do mapa aberto com a diária estimada, e a nota uma vez só", async () => {
    const quota = await run({ kind: "chooseArea", base: "Tóquio", area: 1 }, { fetchImpl: noQuota() });
    const note = "A cota de buscas do Google acabou; o que faltou usa estimativas.";
    expect(quota.notes).toEqual([note]);
    expect(quota.bases[0].areas[1].stays[0]).toMatchObject({ source: "osm", nightly: japanFrame().estimates.nightly });
    expect((await run({ kind: "stayType", type: "hostel" }, { frame: quota, fetchImpl: noQuota() })).notes).toEqual([note]);
  });

  it("stayType: esvazia os outros bairros e pula a base sem bairro", async () => {
    const f = japanFrame();
    f.bases[0].areas[1].stays = [stay("Asakusa Inn", 500)];
    f.bases[1] = { ...f.bases[1], areas: [], chosenStay: null };
    const fetchImpl = fakeFetch();
    const next = await run({ kind: "stayType", type: "apartment" }, { frame: f, fetchImpl });
    expect(queries(fetchImpl.calls)).toEqual(["Shinjuku, Tóquio"]);
    expect(next.bases[0].areas[1].stays).toEqual([]);
    expect(next.bases[1]).toEqual(f.bases[1]);
  });

  it("limites: 6 buscas por ajuste; passado o prazo, diz o que faltou; a parada não deixa buscar", async () => {
    const many = japanFrame();
    many.bases = Array.from({ length: 8 }, (_, i) => ({ ...many.bases[0], id: `b${i}`, name: `Cidade ${i}`, nights: 1 }));
    const all = fakeFetch();
    const next = await run({ kind: "stayType", type: "hotel" }, { frame: many, fetchImpl: all });
    expect(serp(all.calls, "google_hotels")).toHaveLength(6);
    expect(next.notes).toEqual(["Parte da hospedagem usa estimativas (limite de buscas por esqueleto)."]);

    const base = { profile, userTexts: [], now: new Date("2026-10-07T12:00:00Z"), cacheDir: join(dir, "c2"), usageFile: join(dir, "u2.json") };
    const late = fakeFetch();
    const cut = await adjustFrame(japanFrame(), { kind: "stayType", type: "hotel" }, { ...base, fetchImpl: late, deadlineMs: -1 });
    expect(queries(late.calls)).toEqual(["Shinjuku, Tóquio"]);
    expect(cut.notes).toEqual(["Faltou tempo para buscar hospedagem em: Gion (Quioto)."]);

    const stopped = fakeFetch();
    await adjustFrame(japanFrame(), { kind: "chooseArea", base: "Tóquio", area: 1 }, { ...base, fetchImpl: stopped, signal: AbortSignal.abort() });
    expect(stopped.calls).toEqual([]);
  });

  it("dates: recusa volta inexistente, aceita hoje, corta em 14 dias e mantém trechos e tipo de voo", async () => {
    expect(await msg({ kind: "dates", start: "2026-12-01", end: "2026-12-32" })).toBe("A data 2026-12-32 não existe; use AAAA-MM-DD.");
    const f = { ...japanFrame(), flights: { ...japanFrame().flights, chosen: 0 } };
    const today = await run({ kind: "dates", start: "2026-10-07", end: "2026-10-30" }, { frame: f });
    expect(today.dates).toEqual({ start: "2026-10-07", end: "2026-10-20", example: false });
    expect(today.notes).toEqual(["A viagem tem 24 dias; planejo até 14 dias."]);
    expect(today.legs).toEqual(f.legs);
    expect(today.flights.options[today.flights.chosen].label).toBe("cheapest");
  });

  it("dates sem cota: o voo vira estimativa por pessoa a partir do escolhido, com a nota da cota", async () => {
    const f = japanFrame();
    f.flights.options[1].price = { low: 12001, high: 13000 };
    f.bases = [{ ...f.bases[0], nights: 10, areas: [], chosenStay: null }];
    const next = await run({ kind: "dates", start: "2026-12-01", end: "2026-12-08" }, { frame: f, fetchImpl: noQuota() });
    expect(next.flights.options).toEqual([expect.objectContaining({ source: "estimate", price: { low: 12002, high: 13000 } })]);
    expect(next.notes).toContain("A cota de buscas do Google acabou; o que faltou usa estimativas.");
  });

  it("removeBase: avisa do trecho que não conhece e mantém o custo do trecho que ficou", async () => {
    const f = japanFrame();
    f.bases.push({ ...mkBase("osaka", "Osaka", 34.69, 135.5, 2, []), chosenStay: null });
    f.legs = [{ ...f.legs[0], costPerPerson: { low: 50, high: 60 } }, f.legs[1], { from: "Osaka", to: "Recife", mode: "flight", source: "estimate" }];
    const next = await run({ kind: "removeBase", base: "Quioto" }, { frame: f });
    expect(next.notes).toEqual(["Não sei como ir de Tóquio a Osaka; deixei ônibus como estimativa."]);
    expect(next.legs[0].costPerPerson).toEqual({ low: 50, high: 60 });
    expect((await run({ kind: "removeBase", base: "Quioto" }, { frame: { ...f, lang: "en" } })).notes[0]).toMatch(/^I don't know how to get from Tóquio to Osaka/);
  });

  it("ritmo: a criança mais nova decide o aviso de poucas noites", async () => {
    const f = japanFrame();
    f.people = { adults: 2, children: 2, childrenAges: [12, 4] };
    f.bases[1].nights = 2;
    f.bases[0].nights = 8;
    f.bases.push({ ...mkBase("osaka", "Osaka", 34.69, 135.5, 1, []), chosenStay: null });
    const next = await run({ kind: "removeBase", base: "Osaka" }, { frame: { ...f, bases: [f.bases[1], f.bases[0], f.bases[2]] } });
    expect(next.notes.some((n) => n.includes("com criança pequena"))).toBe(true);
  });

  it("a planejadora recebe todas as pessoas, a regra da criança pequena, a da base com carro e o pedido livre", async () => {
    const f = japanFrame();
    f.people = { adults: 2, children: 2, childrenAges: [12, 4] };
    f.car.perBase.quioto = { use: true, why: "serra" };
    const model = planner(planOf(f));
    await run({ kind: "custom", instruction: "Trocar para trem noturno" }, { frame: f, model });
    const sent = promptOf(model);
    expect(sent).toContain("Pedido da pessoa: Trocar para trem noturno");
    expect(sent).toMatch(/4 pessoas/);
    expect(sent).toContain("Há criança menor de 6 anos");
    expect(sent).toMatch(/Regras do viajante[^#]*estacionamento[^#]*Quioto/i);
  });

  it("parar interrompe a planejadora", async () => {
    const stop = new AbortController();
    const model = new MockLanguageModelV4({
      doGenerate: async ({ abortSignal }) => {
        stop.abort(new Error("parou"));
        expect(abortSignal?.aborted).toBe(true);
        throw stop.signal.reason;
      },
    });
    await expect(
      adjustFrame(japanFrame(), { kind: "cheaper" }, { profile, userTexts: [], model, fetchImpl: fakeFetch(), signal: stop.signal, cacheDir: join(dir, "c"), usageFile: join(dir, "u.json") }),
    ).rejects.toThrow("parou");
  });

  it("addBase: noites demais param no que cabe; carro e avisos entram; a base renomeada perto do pedido não é confundida", async () => {
    const f = japanFrame();
    const plan = planOf(f, {}, [osaka()]);
    const next = await run({ kind: "addBase", name: "Osaka", nights: 12, after: "Quioto" }, { model: planner(plan), profile: { ...profile, pacing: "slow" } });
    expect(nightsOf(next)).toEqual([1, 1, 8]);
    expect(next.car.perBase.quioto).toEqual({ use: false, why: "ônibus" });
    expect(next.notes.some((n) => n.includes("no ritmo tranquilo"))).toBe(true);

    // Osaka a menos de 20 km de uma base que a planejadora tirou: é nova, não a antiga renomeada
    const near = japanFrame();
    const without = planOf({ ...near, bases: [near.bases[0]] }, {}, [osaka({ latitude: 35.02, longitude: 135.77, nights: 5 })]);
    const added = await run({ kind: "addBase", name: "Osaka", nights: 5, after: "Tóquio" }, { frame: near, model: planner(without) });
    expect(added.bases.map((b) => b.id)).toEqual(["toquio", "osaka"]);
  });

  it("addBase sem cota: a base nova usa hotéis do mapa aberto e a nota avisa", async () => {
    const next = await run({ kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" }, { model: planner(planOf(japanFrame(), {}, [osaka()])), fetchImpl: noQuota() });
    expect(next.notes).toContain("A cota de buscas do Google acabou; o que faltou usa estimativas.");
  });

  it("base renomeada: vale a mais próxima até 20 km; mais longe é outra cidade", async () => {
    const f = japanFrame();
    f.bases = [{ ...f.bases[1], id: "longe", name: "Longe", latitude: 35.1, nights: 5 }, { ...f.bases[1], nights: 5 }];
    const ids = async (latitude: number) => {
      const plan = planOf(f, { quioto: { name: "Kyoto", latitude } });
      plan.bases = [plan.bases[1]];
      plan.bases[0].nights = 10;
      return (await run({ kind: "cheaper" }, { frame: f, model: planner(plan) })).bases.map((b) => b.id);
    };
    expect(await ids(35.02)).toEqual(["quioto"]);
    expect(await ids(34.85)).toEqual(["quioto"]); // a 18 km
    expect(await ids(34.7)).toEqual(["kyoto"]); // a 34 km
    f.bases.reverse();
    const plan = planOf(f, { quioto: { name: "Kyoto", latitude: 35.02, nights: 10 } });
    plan.bases = [plan.bases[0]];
    expect((await run({ kind: "cheaper" }, { frame: f, model: planner(plan) })).bases.map((b) => b.id)).toEqual(["quioto"]);
  });

  it("pedido sem como cumprir: diz o que faltou, no idioma do esqueleto", async () => {
    const add: FrameChange = { kind: "addBase", name: "Osaka", nights: 2, after: "Quioto" };
    await expect(run(add, { model: planner(planOf(japanFrame())) })).rejects.toThrow("A planejadora não incluiu Osaka; tente de novo.");
    expect(await msg(add, { profile: { ...profile, destination: undefined } })).toBe("Falta o destino no perfil; sem ele não dá para conferir as bases.");
    const noPlanner = adjustFrame({ ...japanFrame(), lang: "en" }, add, { profile, userTexts: [] });
    await expect(noPlanner).rejects.toThrow("This change needs the planner (AI) and it isn't available right now.");
    expect(FrameChangeSchema.safeParse({ kind: "custom", instruction: "  a  " }).success).toBe(false);
  });

  it("as buscas contam no orçamento recebido e vão no idioma do esqueleto", async () => {
    const budget = new SearchBudget(1);
    const fetchImpl = fakeFetch();
    const opts = { profile, userTexts: [], fetchImpl, budget, cacheDir: join(dir, "c"), usageFile: join(dir, "u.json") };
    await adjustFrame({ ...japanFrame(), lang: "en" }, { kind: "stayType", type: "guesthouse" }, opts);
    expect(budget.used).toBe(1);
    expect(serp(fetchImpl.calls, "google_hotels").map((p) => [p.get("q"), p.get("hl")])).toEqual([["guesthouse, Shinjuku, Tóquio", "en"]]);
  });

  it("custom: bairro que já existe vira o escolhido, com ou sem busca, e os outros ficam", async () => {
    const f = japanFrame();
    f.bases[0].chosenStay = 1;
    const ask = (areas: string[], frame = f, fetchImpl = fakeFetch()) =>
      run({ kind: "custom", instruction: "Mudar o bairro" }, {
        frame, fetchImpl,
        model: planner(planOf(frame, { toquio: { anchors: [], areas: areas.map((name) => ({ name, latitude: 35.7, longitude: 139.7, why: "novo" })) } })),
      });
    const same = await ask(["shinjuku"]);
    expect([same.bases[0].chosenArea, same.bases[0].chosenStay]).toEqual([0, 1]);
    expect(same.bases[0].anchors).toEqual(["A", "B"]);

    const calls = fakeFetch();
    const searched = await ask(["Asakusa"], f, calls);
    expect(queries(calls.calls)).toEqual(["Asakusa, Tóquio"]);
    expect(searched.bases[0].chosenArea).toBe(1);
    expect(searched.bases[0].areas[1].stays.length).toBeGreaterThan(0);
    expect(searched.bases[0].areas[0].stays.map((s) => s.name)).toEqual(["Hotel Gracery", "Keio Plaza"]);

    const ready = { ...f, bases: [{ ...f.bases[0], areas: [f.bases[0].areas[0], { ...f.bases[0].areas[1], stays: [stay("Asakusa Inn", 500)] }] }, f.bases[1]] };
    const none = fakeFetch();
    const chosen = await ask(["Asakusa"], ready, none);
    expect([chosen.bases[0].chosenArea, chosen.bases[0].chosenStay, none.calls.length]).toEqual([1, 0, 0]);

    const fresh = await ask(["Ueno"], f, nothing());
    expect(fresh.bases[0].areas.map((a) => a.name)).toEqual(["Ueno", "Shinjuku", "Asakusa"]);
    expect(fresh.bases[0].chosenStay).toBeNull();
  });

  it("cheaper: o bairro que a planejadora pôs na frente vira o escolhido, com a estadia mais barata, sem tocar no esqueleto de antes", async () => {
    const f = japanFrame();
    f.bases[0].areas[1].stays = [stay("Asakusa View", 650), stay("Asakusa Inn", 500)];
    const before = structuredClone(f);
    const areas = [...planOf(f).bases[0].areas].reverse();
    const next = await run({ kind: "cheaper" }, { frame: f, model: planner(planOf(f, { toquio: { areas } })) });
    expect([next.bases[0].chosenArea, next.bases[0].chosenStay]).toEqual([1, 1]);
    expect(next.bases[0].anchors).toEqual(["A", "B"]);
    expect(f).toEqual(before);
  });
});
