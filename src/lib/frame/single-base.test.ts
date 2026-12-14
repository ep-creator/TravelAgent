import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asSchema } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import flightsFixture from "@/lib/sources/__fixtures__/google_flights.json";
import hotelsFixture from "@/lib/sources/__fixtures__/google_hotels.json";
import parkingFixture from "@/lib/sources/__fixtures__/google_hotels_parking.json";
import { describedIn, untranslated } from "@/lib/i18n/schema";
import type { TravelerProfile } from "@/lib/profile";
import { resetServerHealth } from "@/lib/tools/places";
import { FrameChangeError } from "./adjust/context";
import { frameBudget } from "./budget";
import { TripFrameSchema, type Base, type TripFrame } from "./schema";
import { planSingleBase, SingleBaseSchema } from "./single-base";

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
  destination: { name: "Lagos do Norte da Itália", country: "Itália", latitude: 45.5, longitude: 10, kind: "region" },
  origin: "Recife",
  when: { startDate: "2026-11-10", endDate: "2026-11-18" },
  party: { type: "couple", size: 2 },
  pacing: "balanced",
  budget: { level: "moderate" },
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "if-worth",
  inferred: [],
};

const mkBase = (id: string, name: string, latitude: number, longitude: number, nights: number): Base => ({
  id,
  name,
  latitude,
  longitude,
  nights,
  why: `Por que ${name}`,
  anchors: ["A", "B"],
  dayTrips: [],
  areas: [{ name: `Centro de ${name}`, latitude, longitude, why: "central", stays: [{ name: `Hotel ${name}`, nightly: { low: 300, high: 400 }, amenities: ["wifi"], breakfast: false, source: "google" }] }],
  chosenArea: 0,
  chosenStay: 0,
});

/** Recife → Milão (3) → Verona (2) → Veneza (3) → Recife: 9 dias, 8 noites. */
function frame3(): TripFrame {
  const frame: TripFrame = {
    version: 4,
    status: "approved",
    currency: "BRL",
    people: { adults: 2, children: 0, childrenAges: [] },
    dates: { start: "2026-11-10", end: "2026-11-18", example: false },
    iata: { from: "REC", to: "MXP" },
    bases: [mkBase("milao", "Milão", 45.46, 9.19, 3), mkBase("verona", "Verona", 45.44, 10.99, 2), mkBase("veneza", "Veneza", 45.44, 12.33, 3)],
    legs: [
      { from: "Recife", to: "Milão", mode: "flight", source: "estimate" },
      { from: "Milão", to: "Verona", mode: "train", costPerPerson: { low: 20, high: 30 }, why: "trem direto", source: "estimate" },
      { from: "Verona", to: "Veneza", mode: "train", costPerPerson: { low: 15, high: 25 }, why: "trem", source: "estimate" },
      { from: "Veneza", to: "Recife", mode: "flight", source: "estimate" },
    ],
    flights: {
      options: [{ label: "best", price: { low: 12000, high: 12000 }, airlines: ["TAP"], stops: 1, durationMin: 1600, source: "google" }],
      chosen: 0,
      searchUrl: "https://www.google.com/travel/flights",
      source: "google",
    },
    car: { perBase: { milao: { use: false, why: "metrô" }, verona: { use: false, why: "a pé" }, veneza: { use: false, why: "barco" } } },
    estimates: {
      foodPerDayPerPerson: { low: 150, high: 250 },
      localTransportPerDayPerPerson: { low: 40, high: 80 },
      carPerDay: { low: 300, high: 450 },
      nightly: { low: 600, high: 900 },
    },
    budget: { lines: [], total: { low: 0, high: 0 } },
    notes: ["nota antiga"],
  };
  return { ...frame, budget: frameBudget(frame, profile) };
}

const planned = (name: string, lat: number, lon: number, car = false, legMode: "train" | "car" = "train") => ({
  name,
  latitude: lat,
  longitude: lon,
  why: `Por que ${name}`,
  anchors: ["Duomo", "Lago"],
  dayTrips: ["Bellagio"],
  areas: [{ name: "Centro", latitude: lat, longitude: lon, why: "central" }],
  car: { use: car, why: car ? "bate-voltas" : "a pé" },
  legIn: { mode: legMode, why: "chegada", costPerPerson: { low: 40, high: 50 } },
  legOut: { mode: legMode, why: "saída", costPerPerson: { low: 60, high: 70 } },
});

const osm = { elements: [{ type: "node", id: 1, lat: 46, lon: 8.95, tags: { name: "Hotel Sakura", tourism: "hotel" } }] };
function fakeFetch(hotels: unknown = hotelsFixture) {
  const calls: string[] = [];
  const f = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("serpapi.com")) {
      const engine = new URL(url).searchParams.get("engine");
      return new Response(JSON.stringify(engine === "google_flights" ? flightsFixture : hotels), { status: 200 });
    }
    return new Response(JSON.stringify(osm), { status: 200 });
  });
  return Object.assign(f as unknown as typeof fetch, { calls });
}
const overpassCalls = (calls: string[]) => calls.filter((u) => !u.includes("serpapi.com"));

let dir: string;
let savedKey: string | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "single-base-"));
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

const run = (
  o: { name: string; nights?: number; at: number; replace?: boolean; plan?: unknown; frame?: TripFrame; fetchImpl?: typeof fetch },
  model = new MockLanguageModelV4({ doGenerate: [result(o.plan ?? planned(o.name, 46, 8.95))] }),
) =>
  planSingleBase({
    frame: o.frame ?? frame3(),
    profile,
    userTexts: ["quero lagos"],
    name: o.name,
    nights: o.nights ?? 2,
    at: o.at,
    replace: o.replace,
    model,
    fetchImpl: o.fetchImpl ?? fakeFetch(),
    cacheDir: join(dir, "cache"),
    usageFile: join(dir, "usage.json"),
  });

describe("planSingleBase", () => {
  it("troca a base 2 de 3 por Lugano: as outras ficam iguais; só 2 trechos e o orçamento mudam", async () => {
    const before = frame3();
    const out = await run({ name: "Lugano", at: 1, replace: true });
    expect(out.bases[0]).toEqual(before.bases[0]);
    expect(out.bases[2]).toEqual(before.bases[2]);
    expect(out.bases[1].name).toBe("Lugano");
    expect(out.bases[1].id).toBe("lugano");
    expect(out.bases[1].nights).toBe(2);
    expect(out.bases[1].anchors).toEqual(["Duomo", "Lago"]);
    expect(out.bases[1].chosenStay).toBe(0);
    expect(out.bases[1].areas[0].stays.length).toBeGreaterThan(0);
    expect(out.legs).toHaveLength(4);
    expect(out.legs[0]).toEqual(before.legs[0]);
    expect(out.legs[3]).toEqual(before.legs[3]);
    expect(out.legs[1]).toMatchObject({ from: "Milão", to: "Lugano", mode: "train", why: "chegada", costPerPerson: { low: 40, high: 50 } });
    expect(out.legs[2]).toMatchObject({ from: "Lugano", to: "Veneza", mode: "train", why: "saída", costPerPerson: { low: 60, high: 70 } });
    expect(out.car.perBase).toEqual({ milao: before.car.perBase.milao, lugano: { use: false, why: "a pé" }, veneza: before.car.perBase.veneza });
    expect(out.status).toBe("approved");
    expect(out.version).toBe(before.version + 1);
    expect(out.budget).toEqual(frameBudget(out, profile));
    expect(out.budget).not.toEqual(before.budget);
    expect(out.flights).toEqual(before.flights);
    expect(out.notes).toContain("nota antiga");
    expect(TripFrameSchema.safeParse(out).success).toBe(true);
  });

  it("insere Como com 2 noites depois da base 1: 4 bases e a mesma soma de noites", async () => {
    const before = frame3();
    const model = new MockLanguageModelV4({ doGenerate: [result(planned("Como", 45.81, 9.08))] });
    const out = await run({ name: "Como", nights: 2, at: 1 }, model);
    expect(out.bases.map((b) => b.id)).toEqual(["milao", "como", "verona", "veneza"]);
    const sum = (f: TripFrame) => f.bases.reduce((n, b) => n + b.nights, 0);
    expect(sum(out)).toBe(sum(before));
    expect(out.bases[1].nights).toBe(2);
    expect(out.bases.map((b) => b.nights)).toEqual([3, 2, 2, 1]);
    expect({ ...out.bases[0] }).toEqual(before.bases[0]);
    expect(out.bases[2]).toEqual(before.bases[1]);
    expect(out.legs.map((l) => `${l.from}>${l.to}`)).toEqual(["Recife>Milão", "Milão>Como", "Como>Verona", "Verona>Veneza", "Veneza>Recife"]);
    expect(out.legs[3]).toEqual(before.legs[2]);
    expect(out.legs[4]).toEqual(before.legs[3]);
    expect(out.dates).toEqual(before.dates);
    // o dossiê leva o esqueleto atual
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain("Verona");
  });

  it("insere no fim: o trecho de saída vira o voo de volta, sem custo", async () => {
    const out = await run({ name: "Como", nights: 1, at: 3, plan: { ...planned("Como", 45.81, 9.08), legOut: { mode: "flight", why: "volta", costPerPerson: { low: 900, high: 900 } } } });
    expect(out.bases.map((b) => b.id)).toEqual(["milao", "verona", "veneza", "como"]);
    expect(out.legs.at(-1)).toMatchObject({ from: "Como", to: "Recife", mode: "flight" });
    expect(out.legs.at(-1)?.costPerPerson).toBeUndefined();
    expect(out.legs).toHaveLength(5);
  });

  it("cidade que já é base: FrameChangeError em português, sem chamar a planejadora", async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => Promise.reject(new Error("não devia chamar")) });
    await expect(run({ name: "verona", at: 1 }, model)).rejects.toThrow(FrameChangeError);
    await expect(run({ name: "VERONA", at: 0 }, model)).rejects.toThrow('"VERONA" já é uma base da viagem.');
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("em inglês a mensagem é em inglês", async () => {
    const en = { ...frame3(), lang: "en" as const };
    await expect(run({ name: "Verona", at: 1, frame: en })).rejects.toThrow('"Verona" is already a base on this trip.');
  });

  it("a planejadora devolve uma cidade que já é base: erro, nada muda", async () => {
    await expect(run({ name: "Lugano", at: 1, plan: planned("Verona", 45.44, 10.99) })).rejects.toThrow('"Verona" já é uma base da viagem.');
  });

  it("cidade fora do raio do destino: FrameChangeError com a mensagem de distância", async () => {
    const err = await run({ name: "Tóquio", at: 1, plan: planned("Tóquio", 35.68, 139.76) }).catch((e) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect(err.message).toContain("800 km");
    expect(err.message).toContain("Lagos do Norte da Itália");
  });

  it("base nova com carro: a busca de hotel pede estacionamento (Overpass)", async () => {
    const fetchImpl = fakeFetch(parkingFixture);
    const out = await run({ name: "Lugano", at: 1, replace: true, plan: planned("Lugano", 46, 8.95, true), fetchImpl });
    expect(out.car.perBase.lugano.use).toBe(true);
    expect(overpassCalls(fetchImpl.calls)).toHaveLength(1);
    // só a base nova é buscada
    expect(fetchImpl.calls.filter((u) => u.includes("engine=google_hotels"))).toHaveLength(1);
  });

  it("sem carro na base nova: não consulta o Overpass", async () => {
    const fetchImpl = fakeFetch(parkingFixture);
    await run({ name: "Lugano", at: 1, replace: true, fetchImpl });
    expect(overpassCalls(fetchImpl.calls)).toHaveLength(0);
  });

  it("ninguém dirige: o carro e os trechos de carro viram não e ônibus", async () => {
    const out = await planSingleBase({
      frame: frame3(),
      profile: { ...profile, driving: "no" },
      userTexts: [],
      name: "Lugano",
      nights: 2,
      at: 1,
      replace: true,
      model: new MockLanguageModelV4({ doGenerate: [result(planned("Lugano", 46, 8.95, true, "car"))] }),
      fetchImpl: fakeFetch(),
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
    });
    expect(out.car.perBase.lugano.use).toBe(false);
    expect(out.legs[1].mode).toBe("bus");
    expect(out.legs[2].mode).toBe("bus");
  });

  it("a planejadora só pode usar o prazo menos 15 s (reserva das buscas); estourar vira FrameChangeError", async () => {
    vi.useFakeTimers();
    try {
      const model = new MockLanguageModelV4({
        doGenerate: (opts) => new Promise((_, reject) => opts.abortSignal?.addEventListener("abort", () => reject(opts.abortSignal?.reason))),
      });
      let err: unknown;
      const p = planSingleBase({ frame: frame3(), profile, userTexts: [], name: "Como", nights: 2, at: 1, model, deadlineMs: 60_000, fetchImpl: fakeFetch(), cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") }).catch((e) => (err = e));
      await vi.advanceTimersByTimeAsync(44_999);
      expect(err).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await p;
      expect(err).toBeInstanceOf(FrameChangeError);
      expect((err as Error).message).toBe("A planejadora demorou demais; tente de novo.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("estourar o prazo da planejadora em inglês: mensagem em inglês", async () => {
    vi.useFakeTimers();
    try {
      const model = new MockLanguageModelV4({
        doGenerate: (opts) => new Promise((_, reject) => opts.abortSignal?.addEventListener("abort", () => reject(opts.abortSignal?.reason))),
      });
      let err: unknown;
      const p = planSingleBase({ frame: { ...frame3(), lang: "en" }, profile, userTexts: [], name: "Como", nights: 2, at: 1, model, deadlineMs: 20_000, fetchImpl: fakeFetch(), cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") }).catch((e) => (err = e));
      await vi.advanceTimersByTimeAsync(5_000);
      await p;
      expect(err).toBeInstanceOf(FrameChangeError);
      expect((err as Error).message).toBe("The planner took too long; try again.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("parar pelo chamador propaga como cancelamento, não como 'demorou demais'", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: (opts) => new Promise((_, reject) => opts.abortSignal?.addEventListener("abort", () => reject(opts.abortSignal?.reason))),
    });
    const user = new AbortController();
    const p = planSingleBase({ frame: frame3(), profile, userTexts: [], name: "Como", nights: 2, at: 1, model, signal: user.signal, fetchImpl: fakeFetch(), cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") });
    setTimeout(() => user.abort(new DOMException("cancelado", "AbortError")), 10);
    const err = await p.catch((e) => e);
    expect(err).not.toBeInstanceOf(FrameChangeError);
    expect((err as Error).name).toBe("AbortError");
  });

  it("insere quando não há noites sobrando: erro claro", async () => {
    await expect(run({ name: "Como", nights: 6, at: 1 })).rejects.toThrow(FrameChangeError);
  });

  it("posição inválida: erro claro", async () => {
    await expect(run({ name: "Como", at: 9 })).rejects.toThrow(FrameChangeError);
    await expect(run({ name: "Lugano", at: 3, replace: true })).rejects.toThrow(FrameChangeError);
  });

  it("não muda o frame de entrada", async () => {
    const input = frame3();
    const copy = structuredClone(input);
    await run({ name: "Lugano", at: 1, replace: true, frame: input });
    expect(input).toEqual(copy);
  });

  it("todas as descrições do esquema têm tradução para o inglês", async () => {
    expect(await untranslated(asSchema(SingleBaseSchema))).toEqual([]);
    expect(describedIn(SingleBaseSchema, "en")).toBeTruthy();
  });
});
