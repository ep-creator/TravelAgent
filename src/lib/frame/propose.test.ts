import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import flightsFixture from "@/lib/sources/__fixtures__/google_flights.json";
import hotelsFixture from "@/lib/sources/__fixtures__/google_hotels.json";
import parkingFixture from "@/lib/sources/__fixtures__/google_hotels_parking.json";
import directionsFixture from "@/lib/sources/__fixtures__/google_maps_directions.json";
import { SearchBudget } from "@/lib/sources/serpapi";
import { resetServerHealth } from "@/lib/tools/places";
import type { TravelerProfile } from "@/lib/profile";
import { framePrompt, proposeFrame } from "./propose";
import { FrameError, type FramePlan } from "./rules";
import { TripFrameSchema, type TripFrame } from "./schema";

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
  when: { month: "abril", days: 10 },
  party: { type: "couple", size: 2 },
  pacing: "balanced",
  budget: { level: "moderate" },
  interests: ["comida", "templos"],
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "if-worth",
  inferred: [],
};

const base = (name: string, latitude: number, longitude: number, nights: number) => ({
  name,
  latitude,
  longitude,
  nights,
  why: `Por que ${name}`,
  anchors: ["A", "B"],
  dayTrips: [],
  areas: [
    { name: `${name} Centro`, latitude, longitude, why: "central" },
    { name: `${name} Norte`, latitude: latitude + 0.01, longitude, why: "calmo" },
  ],
});

const plan: FramePlan = {
  bases: [base("Tóquio", 35.68, 139.76, 5), base("Kyoto", 35.01, 135.77, 6)], // 11 noites: o código corrige para 9
  legs: [
    { from: "Recife", to: "Tóquio", mode: "flight", why: "voo", costPerPerson: { low: 0, high: 0 } },
    { from: "Tóquio", to: "Kyoto", mode: "train", why: "shinkansen", costPerPerson: { low: 300, high: 400 } },
    { from: "Kyoto", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 0, high: 0 } },
  ],
  car: [
    { base: "Tóquio", use: false, why: "metrô" },
    { base: "Kyoto", use: false, why: "ônibus" },
  ],
  iata: { from: "REC", to: "NRT" },
  estimates: {
    flightPerPerson: { low: 6000, high: 9000 },
    nightly: { low: 100, high: 150 },
    foodPerDayPerPerson: { low: 150, high: 250 },
    localTransportPerDayPerPerson: { low: 40, high: 80 },
    carPerDay: { low: 300, high: 450 },
  },
};

const osm = {
  elements: [
    { type: "node", id: 1, lat: 35.68, lon: 139.76, tags: { name: "Hotel Sakura", tourism: "hotel" } },
    { type: "node", id: 2, lat: 35.681, lon: 139.761, tags: { name: "Ryokan Fuji", tourism: "guest_house" } },
  ],
};

/** fetch simulado: SerpApi pelos fixtures (por engine) e Overpass com 2 hotéis. */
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

const serp = (calls: string[], engine: string) => calls.filter((u) => u.includes("serpapi.com") && u.includes(`engine=${engine}`));

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "propose-test-"));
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

const run = (opts: { model?: MockLanguageModelV4; profile?: TravelerProfile; budget?: SearchBudget; fetchImpl?: typeof fetch; deadlineMs?: number } = {}) =>
  proposeFrame({
    profile: opts.profile ?? profile,
    userTexts: ["quero comer bem"],
    model: opts.model ?? new MockLanguageModelV4({ doGenerate: [result(plan)] }),
    fetchImpl: opts.fetchImpl ?? fakeFetch(),
    now: new Date("2026-10-07T12:00:00Z"),
    budget: opts.budget,
    deadlineMs: opts.deadlineMs,
    cacheDir: join(dir, "cache"),
    usageFile: join(dir, "usage.json"),
  });

const nightsSum = (f: TripFrame) => f.bases.reduce((n, b) => n + b.nights, 0);

describe("proposeFrame", () => {
  it("carro na base: a busca exige estacionamento e o hotel escolhido o tem (o de melhor nota, sem vaga, fica de fora)", async () => {
    const withCar = { ...plan, car: [{ base: "Tóquio", use: true, why: "serra" }, { base: "Kyoto", use: false, why: "ônibus" }] };
    const frame = await run({ model: new MockLanguageModelV4({ doGenerate: [result(withCar)] }), fetchImpl: fakeFetch(parkingFixture) });
    expect(frame.bases[0].areas[0].stays[0].parking).toBe("onsite");
    expect(frame.bases[0].areas[0].stays[0].name).toBe("Hotel Com Vaga");
  });

  it("regra de estacionamento no hotel (onsite) vale mesmo sem carro, só na base citada", async () => {
    const withRule: TravelerProfile = {
      ...profile,
      rules: [{ id: "r1", text: "garagem em Tóquio", kind: "lodgingParking", parking: "onsite", baseName: "Tóquio", source: "chat" }],
    };
    const frame = await run({ profile: withRule, fetchImpl: fakeFetch(parkingFixture) });
    expect(frame.bases[0].areas[0].stays[0].name).toBe("Hotel Com Vaga");
    expect(frame.bases[1].areas[0].stays[0].name).toBe("Hotel Sem Vaga");
  });

  it("sem carro e sem regras: continua o de melhor nota", async () => {
    const frame = await run({ fetchImpl: fakeFetch(parkingFixture) });
    expect(frame.bases[0].areas[0].stays[0].name).toBe("Hotel Sem Vaga");
  });

  it("devolve um frame válido em rascunho, com as noites somando dias − 1", async () => {
    const model = new MockLanguageModelV4({ doGenerate: [result(plan)] });
    const frame = await run({ model });
    expect(() => TripFrameSchema.parse(frame)).not.toThrow();
    expect(frame.status).toBe("draft");
    expect(frame.version).toBe(1);
    expect(nightsSum(frame)).toBe(9);
    expect(frame.currency).toBe("BRL");
    expect(frame.people).toEqual({ adults: 2, children: 0, childrenAges: [] });
    expect(frame.bases.map((b) => b.id)).toEqual(["toquio", "kyoto"]);
    expect(frame.car.perBase).toEqual({ toquio: { use: false, why: "metrô" }, kyoto: { use: false, why: "ônibus" } });
    // datas de exemplo: abril, ida no dia 10, 10 dias
    expect(frame.dates).toEqual({ start: "2027-04-10", end: "2027-04-19", example: true });
    expect(frame.notes).toContain("Datas de exemplo (10 a 19 abr): os preços mudam quando você fixar as datas.");
    expect(frame.budget.lines.map((l) => l.key)).toContain("lodging");

    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("quero comer bem"); // dossiê
    expect(prompt).toContain("9 noites");
    expect(prompt).toContain("dayTrips");
    expect(prompt).toContain("5000 km");
    expect(prompt).toContain("No máximo 6 bases");
  });

  it.each(["USD", "US$"])("perfil em %s: a SerpApi recebe currency=USD no voo e na hospedagem, e o frame fica em USD", async (said) => {
    const fetchImpl = fakeFetch();
    const frame = await run({ fetchImpl, profile: { ...profile, budget: { level: "moderate", currency: said } } });
    expect(frame.currency).toBe("USD");
    const flights = serp(fetchImpl.calls, "google_flights").map((u) => new URL(u).searchParams);
    const hotels = serp(fetchImpl.calls, "google_hotels").map((u) => new URL(u).searchParams);
    expect(flights.length).toBeGreaterThan(0);
    expect(hotels.length).toBeGreaterThan(0);
    for (const p of [...flights, ...hotels]) {
      expect(p.get("currency")).toBe("USD");
      expect(p.get("hl")).toBe("pt-BR");
      expect(p.get("gl")).toBe("br");
    }
  });

  it("voo do Google (opção best escolhida) e hospedagem no bairro 0 de cada base", async () => {
    const fetchImpl = fakeFetch();
    const frame = await run({ fetchImpl });
    expect(frame.flights.source).toBe("google");
    expect(frame.flights.options[frame.flights.chosen].label).toBe("best");
    for (const b of frame.bases) {
      expect(b.areas[0].stays.length).toBeGreaterThan(0);
      expect(b.areas[0].stays[0].source).toBe("google");
      expect(b.chosenArea).toBe(0);
      expect(b.chosenStay).toBe(0);
    }
    expect(frame.bases[0].areas[1].stays.length).toBeGreaterThan(0);
    // o voo pede as datas e o grupo; as estadias de cada base vão nas noites dela
    const flightUrl = new URL(serp(fetchImpl.calls, "google_flights")[0]);
    expect(flightUrl.searchParams.get("outbound_date")).toBe("2027-04-10");
    expect(flightUrl.searchParams.get("return_date")).toBe("2027-04-19");
    const hotels = serp(fetchImpl.calls, "google_hotels").map((u) => new URL(u).searchParams);
    const kyoto = hotels.find((p) => p.get("q") === "Kyoto Centro, Kyoto")!;
    expect(kyoto.get("check_in_date")).toBe("2027-04-15");
    expect(kyoto.get("check_out_date")).toBe("2027-04-19");
  });

  it("trechos: terrestre entre bases ganha a duração do Google e o custo do modelo; voo não ganha custo", async () => {
    const fetchImpl = fakeFetch();
    const frame = await run({ fetchImpl });
    expect(frame.legs.map((l) => `${l.from}>${l.to}:${l.mode}`)).toEqual(["Recife>Tóquio:flight", "Tóquio>Kyoto:train", "Kyoto>Recife:flight"]);
    const train = frame.legs[1];
    expect(train.durationMin).toBe(16); // travelTime usa a primeira rota do fixture: 970 s
    expect(train.costPerPerson).toEqual({ low: 300, high: 400 });
    expect(train.source).toBe("estimate");
    expect(frame.legs[0].costPerPerson).toBeUndefined();
    expect(frame.legs[2].costPerPerson).toBeUndefined();
    const dir = new URL(serp(fetchImpl.calls, "google_maps_directions")[0]);
    expect(dir.searchParams.get("travel_mode")).toBe("3"); // trem → transit
  });

  it("sem chave: tudo com reserva e o frame continua válido", async () => {
    delete process.env.SERP_API_API_KEY;
    const frame = await run();
    expect(() => TripFrameSchema.parse(frame)).not.toThrow();
    expect(frame.flights.options[0].source).toBe("estimate");
    expect(frame.flights.options[0].price).toEqual({ low: 12000, high: 18000 }); // 6000–9000 × 2 pessoas
    for (const b of frame.bases) expect(b.areas[0].stays.every((s) => s.source === "osm")).toBe(true);
    expect(frame.legs[1].durationMin).toBeGreaterThan(0);
  });

  it("SearchBudget(2): o voo e uma hospedagem vêm do Google; o resto, da reserva, com a nota do limite por esqueleto", async () => {
    const one: FramePlan = { ...plan, bases: [base("Tóquio", 35.68, 139.76, 9)], legs: [plan.legs[0], { ...plan.legs[2], from: "Tóquio" }], car: [plan.car[0]] };
    const fetchImpl = fakeFetch();
    const frame = await run({ model: new MockLanguageModelV4({ doGenerate: [result(one)] }), budget: new SearchBudget(2), fetchImpl });
    expect(frame.flights.source).toBe("google");
    const [area0, area1] = frame.bases[0].areas;
    expect(area0.stays[0].source).toBe("google");
    expect(area1.stays.length).toBeGreaterThan(0);
    expect(area1.stays.every((s) => s.source === "osm")).toBe(true);
    expect(fetchImpl.calls.filter((u) => u.includes("serpapi.com"))).toHaveLength(2);
    expect(frame.notes).toContain("Parte da hospedagem usa estimativas (limite de buscas por esqueleto).");
    expect(frame.notes.some((n) => /cota de buscas do Google/i.test(n))).toBe(false);
    expect(() => TripFrameSchema.parse(frame)).not.toThrow();
  });

  it("teto curto: o tempo de trajeto não toma a busca da hospedagem do bairro 0", async () => {
    const fetchImpl = fakeFetch();
    const frame = await run({ budget: new SearchBudget(3), fetchImpl }); // 3 − 1 voo − 2 bases = 0 trajetos
    expect(serp(fetchImpl.calls, "google_maps_directions")).toHaveLength(0);
    expect(frame.bases.every((b) => b.areas[0].stays[0].source === "google")).toBe(true);
    expect(frame.legs[1].durationMin).toBeUndefined();
  });

  it("cota da SerpApi esgotada (429): a nota diz que a cota do Google acabou, uma vez", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) =>
      String(input).includes("serpapi.com") ? new Response("{}", { status: 429 }) : new Response(JSON.stringify(osm), { status: 200 }),
    ) as unknown as typeof fetch;
    const frame = await run({ fetchImpl });
    expect(frame.notes.filter((n) => /cota de buscas do Google acabou/.test(n))).toHaveLength(1);
    expect(frame.notes.some((n) => /limite de buscas por esqueleto/.test(n))).toBe(false);
  });

  it("pessoas vêm do perfil: idades cortadas ou completadas com 8", async () => {
    const family: TravelerProfile = { ...profile, party: { type: "family", size: 4, children: 2, childrenAges: [4] } };
    const fetchImpl = fakeFetch();
    const frame = await run({ profile: family, fetchImpl });
    expect(frame.people).toEqual({ adults: 2, children: 2, childrenAges: [4, 8] });
    const hotel = new URL(serp(fetchImpl.calls, "google_hotels")[0]).searchParams;
    expect(hotel.get("children_ages")).toBe("4,8");
    // criança menor de 6: a regra das 3 noites vai no prompt
    const cut: TravelerProfile = { ...profile, party: { type: "family", size: 3, childrenAges: [4, 9, 12] } };
    expect((await run({ profile: cut })).people).toEqual({ adults: 1, children: 3, childrenAges: [4, 9, 12] });
    // 4 idades para 3 crianças: corta para 3
    const extra: TravelerProfile = { ...profile, party: { type: "family", size: 5, children: 3, childrenAges: [4, 9, 12, 15] } };
    expect((await run({ profile: extra })).people).toEqual({ adults: 2, children: 3, childrenAges: [4, 9, 12] });
  });

  it("datas do perfil, quando existem, não são de exemplo", async () => {
    const dated: TravelerProfile = { ...profile, when: { startDate: "2026-12-01", endDate: "2026-12-10" } };
    const frame = await run({ profile: dated });
    expect(frame.dates).toEqual({ start: "2026-12-01", end: "2026-12-10", example: false });
    expect(frame.notes.some((n) => /datas de exemplo/i.test(n))).toBe(false);
  });

  it("datas malformadas caem para datas de exemplo sem quebrar, e ISO com hora ou ano invertido são normalizados", async () => {
    const malformed: TravelerProfile = { ...profile, when: { startDate: "29/12", endDate: "15/01", month: "dezembro", days: 5 } };
    const f1 = await run({ profile: malformed });
    expect(f1.dates.example).toBe(true);
    expect(nightsSum(f1)).toBe(4);

    const withTime: TravelerProfile = { ...profile, when: { startDate: "2026-12-29T00:00:00Z", endDate: "2027-01-03T12:00:00Z" } };
    const f2 = await run({ profile: withTime });
    expect(f2.dates).toEqual({ start: "2026-12-29", end: "2027-01-03", example: false });
    expect(nightsSum(f2)).toBe(5);

    const invertedYear: TravelerProfile = { ...profile, when: { startDate: "2026-12-29", endDate: "2026-01-15", days: 10 } };
    const f3 = await run({ profile: invertedYear });
    expect(f3.dates).toEqual({ start: "2026-12-29", end: "2027-01-07", example: false });
    expect(nightsSum(f3)).toBe(9);
  });

  it("com startDate e endDate, os dias vêm das datas (não de when.days)", async () => {
    const dated: TravelerProfile = { ...profile, when: { startDate: "2026-12-01", endDate: "2026-12-06", days: 10 } };
    const frame = await run({ profile: dated });
    expect(nightsSum(frame)).toBe(5);
    expect(frame.dates).toEqual({ start: "2026-12-01", end: "2026-12-06", example: false });
    const long: TravelerProfile = { ...profile, when: { startDate: "2026-12-01", endDate: "2026-12-30", days: 5 } };
    const capped = await run({ profile: long });
    expect(nightsSum(capped)).toBe(13);
    expect(capped.dates.end).toBe("2026-12-14");
    expect(capped.notes.some((n) => n.includes("planejo até 14 dias"))).toBe(true);
  });

  it("viagem de 20 dias: planeja 14 e diz isso na nota", async () => {
    const long: TravelerProfile = { ...profile, when: { month: "abril", days: 20 } };
    const frame = await run({ profile: long });
    expect(nightsSum(frame)).toBe(13);
    expect(frame.dates.end).toBe("2027-04-23");
    expect(frame.notes.some((n) => n.includes("planejo até 14 dias"))).toBe(true);
  });

  it("bases inválidas na 1ª resposta: tenta de novo com o erro no prompt", async () => {
    const far: FramePlan = { ...plan, bases: [base("Paris", 48.85, 2.35, 9)] };
    const model = new MockLanguageModelV4({ doGenerate: [result(far), result(plan)] });
    const frame = await run({ model });
    expect(frame.bases.map((b) => b.name)).toEqual(["Tóquio", "Kyoto"]);
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toMatch(/recusada/i);
  });

  it("saída malformada na 1ª resposta: tenta de novo", async () => {
    const bad = { ...result(plan), content: [{ type: "text" as const, text: "isto não é JSON" }] };
    const model = new MockLanguageModelV4({ doGenerate: [bad, result(plan)] });
    const frame = await run({ model });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(frame.bases).toHaveLength(2);
  });

  it("a planejadora não responde: FrameError no prazo, sem nova tentativa", async () => {
    vi.useFakeTimers();
    try {
      const model = new MockLanguageModelV4({
        doGenerate: ({ abortSignal }) =>
          new Promise((_, reject) => abortSignal?.addEventListener("abort", () => reject(abortSignal.reason), { once: true })),
      });
      const p = run({ model });
      const settled = p.then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(150_000); // 165 s − 15 s reservados para as buscas
      const err = await settled;
      expect(err).toBeInstanceOf(FrameError);
      expect((err as Error).message).toBe("A planejadora demorou demais; tente de novo.");
      expect(model.doGenerateCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("prazo injetável curto: a planejadora ganha no mínimo 5 s", async () => {
    vi.useFakeTimers();
    try {
      const model = new MockLanguageModelV4({
        doGenerate: ({ abortSignal }) =>
          new Promise((_, reject) => abortSignal?.addEventListener("abort", () => reject(abortSignal.reason), { once: true })),
      });
      let done = false;
      const settled = run({ model, deadlineMs: 1_000 }).then(
        () => null,
        (e: unknown) => e,
      ).finally(() => (done = true));
      await vi.advanceTimersByTimeAsync(4_900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(await settled).toBeInstanceOf(FrameError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("o modelo devolve bases inválidas duas vezes: FrameError", async () => {
    const far: FramePlan = { ...plan, bases: [base("Paris", 48.85, 2.35, 9)] };
    const model = new MockLanguageModelV4({ doGenerate: [result(far), result(far)] });
    await expect(run({ model })).rejects.toBeInstanceOf(FrameError);
  });

  it("perfil sem destino: FrameError sem chamar o modelo", async () => {
    const model = new MockLanguageModelV4({ doGenerate: [result(plan)] });
    await expect(run({ model, profile: { ...profile, destination: undefined } })).rejects.toBeInstanceOf(FrameError);
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});

describe("framePrompt: estacionamento", () => {
  const prompt = (driving: TravelerProfile["driving"], locale: "pt" | "en") =>
    framePrompt({ brief: "", profile: { ...profile, driving }, days: 7, people: 2, currency: "BRL", locale });
  it("com carro, pede bairros onde dá para estacionar (pt e en)", () => {
    expect(prompt("yes", "pt")).toContain("ZTL");
    expect(prompt("yes", "en")).toContain("ZTLs");
  });
  it("sem carro, não fala de ZTL", () => {
    expect(prompt("no", "pt")).not.toContain("ZTL");
    expect(prompt("no", "en")).not.toContain("ZTL");
  });
});
