import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SearchBudget } from "./serpapi";
import { flightFacts } from "../frame/client";
import { exampleDates, findFlights } from "./flights";
import fixture from "./__fixtures__/google_flights.json";

let dir: string;
let usageFile: string;
let saved: string | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "flights-test-"));
  usageFile = join(dir, "usage.json");
  saved = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  if (saved === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = saved;
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const q = { from: "REC", to: "NRT", outbound: "2027-04-10", inbound: "2027-04-23", adults: 2, children: 1, currency: "BRL" };
const reply = (body: unknown, status = 200) => vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
const run = (fetchImpl: typeof fetch, query = q) => {
  return findFlights(query, { budget: new SearchBudget(5), fetchImpl, fallback: { perPerson: { low: 5000, high: 8000 } }, cacheDir: dir, usageFile });
};
const uniq = (n: number) => ({ ...q, outbound: `2027-05-${String(10 + n)}` });


describe("findFlights", () => {
  it("monta cheapest e best a partir do fixture", async () => {
    const f = reply(fixture);
    const r = await run(f as unknown as typeof fetch, uniq(1));
    expect(r.source).toBe("google");
    expect(r.options).toHaveLength(2);
    const best = r.options.find((o) => o.label === "best")!;
    const cheapest = r.options.find((o) => o.label === "cheapest")!;
    expect(cheapest.price.low).toBeLessThanOrEqual(best.price.low);
    expect(best).toMatchObject({ price: { low: 12400, high: 12400 }, airlines: ["ANA", "LATAM"], stops: 1, durationMin: 1309, source: "google" });
    expect(cheapest.stops).toBe(2);
    expect(r.level).toBe("high");
    expect(r.typicalRange).toEqual({ low: 7000, high: 9500 });
    expect(r.fetchedAt).toBeTruthy();
    const url = String(f.mock.calls[0][0]);
    expect(url).toContain("engine=google_flights");
    expect(url).toContain("departure_id=REC");
    expect(url).toContain("children=1");
    expect(url).toContain("currency=BRL");
    expect(url).toContain("hl=pt-BR");
    expect(url).toContain("gl=br");
    expect(r.searchUrl.startsWith("https://www.google.com/travel/flights?q=")).toBe(true);
    expect(r.searchUrl).toContain(encodeURIComponent("Flights from REC to NRT on 2027-05-11 through 2027-04-23"));
    expect(r.searchUrl).not.toContain("segredo123");
    expect(r.searchUrl).not.toContain("api_key");
  });

  it("devolve 1 opção quando o melhor é também o mais barato", async () => {
    const only = { ...fixture, best_flights: [{ ...fixture.best_flights[0], price: 5000 }] };
    const r = await run(reply(only) as unknown as typeof fetch, uniq(2));
    expect(r.options).toHaveLength(1);
  });

  it("voo que o Google mandou sem duração diz que ela não foi informada", async () => {
    const semDuracao = { ...fixture.best_flights[0], total_duration: undefined };
    const r = await run(reply({ best_flights: [semDuracao] }) as unknown as typeof fetch, uniq(3));
    expect(r.options).toHaveLength(1);
    expect(flightFacts(r.options[0])).toMatchObject({ stops: "1 escala", duration: "duração não informada" });
    expect(flightFacts(r.options[0], "en")).toMatchObject({ stops: "1 stop", duration: "duration not given" });
  });

  it("voo que o Google mandou sem trechos nem conexões não vira direto", async () => {
    for (const extra of [{}, { flights: [] }]) {
      const r = await run(reply({ best_flights: [{ price: 5000, total_duration: 600, ...extra }] }) as unknown as typeof fetch, uniq("flights" in extra ? 8 : 7));
      expect(flightFacts(r.options[0])).toMatchObject({ stops: "escalas não informadas", duration: "10 h" });
      expect(flightFacts(r.options[0], "en")).toMatchObject({ stops: "stops not given", duration: "10 h" });
    }
  });

  it("um trecho só, sem conexões (como o Google manda o voo direto), continua direto", async () => {
    const r = await run(reply({ best_flights: [{ price: 5000, total_duration: 600, flights: [{ airline: "TAP" }] }] }) as unknown as typeof fetch, uniq(9));
    expect(flightFacts(r.options[0])).toMatchObject({ airlines: "TAP", stops: "direto" });
  });

  it("IATA inválido vai para a reserva sem buscar", async () => {
    const f = reply(fixture);
    const r = await run(f as unknown as typeof fetch, { ...q, from: "Recife" });
    expect(f).not.toHaveBeenCalled();
    expect(r.source).toBe("estimate");
    expect(r.options).toEqual([expect.objectContaining({ label: "best", source: "estimate", price: { low: 15000, high: 24000 } })]);
    expect(r.searchUrl).toContain("https://www.google.com/travel/flights?q=");
  });

  it("quota vira reserva com nota de cota", async () => {
    const r = await run(reply({}, 429) as unknown as typeof fetch, uniq(3));
    expect(r.source).toBe("estimate");
    expect(r.note).toContain("cota");
  });

  it("sem chave vira reserva sem nota", async () => {
    delete process.env.SERP_API_API_KEY;
    const r = await run(reply(fixture) as unknown as typeof fetch, uniq(4));
    expect(r.source).toBe("estimate");
    expect(r.note).toBeUndefined();
  });

  it("listas vazias viram reserva", async () => {
    const empty = { ...fixture, best_flights: [], other_flights: [] };
    const r = await run(reply(empty) as unknown as typeof fetch, uniq(5));
    expect(r.source).toBe("estimate");
    expect(r.options).toHaveLength(1);
    expect(r.options[0].source).toBe("estimate");
  });

  it("grupos de 4+ pessoas buscam tarifa individual (adults=1) e multiplicam preço e faixa típica", async () => {
    const f = reply(fixture);
    const r = await run(f as unknown as typeof fetch, { ...uniq(6), adults: 6, children: 0 });
    const url = new URL(String(f.mock.calls[0][0]));
    expect(url.searchParams.get("adults")).toBe("1");
    expect(url.searchParams.get("children")).toBe("0");
    const best = r.options.find((o) => o.label === "best")!;
    expect(best.price).toEqual({ low: 12400 * 6, high: 12400 * 6 });
    expect(r.typicalRange).toEqual({ low: 7000 * 6, high: 9500 * 6 });
    expect(r.note).toContain("× 6");
  });
});

describe("exampleDates", () => {
  it("usa o dia 10 do mês no próximo ano quando já passou", () => {
    expect(exampleDates(4, 14, new Date("2026-10-06"))).toEqual({ start: "2027-04-10", end: "2027-04-23" });
  });
  it("usa o dia 10 do mês corrente do ano quando ainda vem", () => {
    expect(exampleDates(11, 7, new Date("2026-10-06"))).toEqual({ start: "2026-11-10", end: "2026-11-16" });
  });
  it("mês atual com o dia 10 já passado vai para o ano seguinte", () => {
    expect(exampleDates(10, 3, new Date("2026-10-20"))).toEqual({ start: "2027-10-10", end: "2027-10-12" });
  });
});
