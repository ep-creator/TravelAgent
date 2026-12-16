import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import hotelsFixture from "@/lib/sources/__fixtures__/google_hotels.json";
import { SearchBudget } from "@/lib/sources/serpapi";
import { resetServerHealth } from "@/lib/tools/places";
import { searchStaysFor, type StayTarget } from "./build";

/** Segura a resposta de cada leitura do cache (numeradas na ordem em que as buscas começam). */
const disk = vi.hoisted(() => ({ reads: 0, before: undefined as undefined | ((read: number) => Promise<void>) }));

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const readFile = async (...args: Parameters<typeof fs.readFile>) => {
    const read = fs.readFile(...args);
    if (disk.before && basename(dirname(String(args[0]))) === "cache") {
      const turn = disk.reads++;
      // o disco de verdade já respondeu: a ordem daqui em diante é só a do teste
      await read.catch(() => {});
      await disk.before(turn);
    }
    return read;
  };
  return { ...fs, readFile };
});

/** As leituras terminam nesta ordem; cada busca liberada anda até onde der antes da próxima. */
function finishReads(order: number[]) {
  const release: (() => void)[] = [];
  const gates = order.map((_, i) => new Promise<void>((ok) => (release[i] = ok)));
  let waiting = 0;
  disk.reads = 0;
  disk.before = async (read) => {
    if (++waiting === order.length) void releaseAll();
    await gates[read];
  };
  const releaseAll = async () => {
    for (const i of order) {
      release[i]();
      await new Promise((ok) => setTimeout(ok, 20));
    }
  };
}

const target = (name: string): StayTarget => ({ city: "Tóquio", area: { name, latitude: 35.68, longitude: 139.76 }, checkIn: "2027-04-10", nights: 3 });
const [main, second, third] = ["Principal", "Segundo", "Terceiro"].map(target);
const osm = { elements: [{ type: "node", id: 1, lat: 35.68, lon: 139.76, tags: { name: "Hotel Sakura", tourism: "hotel" } }] };

let dir: string;

/** fetch simulado: anota os bairros pedidos ao Google e quantos pedidos ficaram abertos ao mesmo tempo. */
function fakeGoogle(onSearch?: () => void) {
  const seen = { areas: [] as string[], open: 0, mostOpen: 0 };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (!url.host.includes("serpapi.com")) return new Response(JSON.stringify(osm), { status: 200 });
    seen.areas.push(url.searchParams.get("q")!.split(",")[0]);
    seen.mostOpen = Math.max(seen.mostOpen, ++seen.open);
    onSearch?.();
    await new Promise((ok) => setTimeout(ok, 150));
    seen.open--;
    return new Response(JSON.stringify(hotelsFixture), { status: 200 });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

async function search(targets: StayTarget[], budget: SearchBudget, google = fakeGoogle(), opts: { deadline?: number; signal?: AbortSignal } = {}) {
  const found = await searchStaysFor(targets, {
    people: { adults: 2, children: 0, childrenAges: [] },
    type: "hotel",
    currency: "BRL",
    targetNightly: { low: 100, high: 150 },
    deadline: opts.deadline,
    serp: { budget, fetchImpl: google.fetchImpl, cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json"), signal: opts.signal },
  });
  return { ...found, sources: found.stays.map((s) => s?.[0]?.source ?? null), google: google.seen };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "build-test-"));
  vi.stubEnv("SERP_API_API_KEY", "segredo123");
  resetServerHealth();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  disk.before = undefined;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe("searchStaysFor: com poucas buscas, vale a ordem da lista", () => {
  it.each([
    { max: 1, expected: ["google", "osm", "osm"] },
    { max: 2, expected: ["google", "google", "osm"] },
  ])("$max busca(s) para três bairros, com o cache do primeiro terminando por último", async ({ max, expected }) => {
    finishReads([2, 1, 0]);
    const budget = new SearchBudget(max);
    const r = await search([main, second, third], budget);
    expect(r.sources).toEqual(expected);
    expect(r.google.areas).toEqual(["Principal", "Segundo"].slice(0, max));
    expect(budget.used).toBe(max);
    expect([r.limitHit, r.quotaHit, r.skipped]).toEqual([true, false, []]);
  });

  it("bairro do meio já no cache não gasta busca nem deixa o de trás passar na frente do primeiro", async () => {
    await search([second], new SearchBudget(1));
    finishReads([1, 2, 0]);
    const budget = new SearchBudget(1);
    const r = await search([main, second, third], budget);
    expect(r.sources).toEqual(["google", "google", "osm"]);
    expect(r.google.areas).toEqual(["Principal"]);
    expect(budget.used).toBe(1);
  });

  it("primeiro bairro já no cache: a busca que sobrou vai para o segundo", async () => {
    await search([main], new SearchBudget(1));
    finishReads([2, 1, 0]);
    const r = await search([main, second, third], new SearchBudget(1));
    expect(r.sources).toEqual(["google", "google", "osm"]);
    expect(r.google.areas).toEqual(["Segundo"]);
  });

  it.each([
    { max: 3, sources: ["google", "google", "google"], limitHit: false },
    { max: 2, sources: ["google", "google", "osm"], limitHit: true },
  ])("cota para $max de três bairros: essas buscas vão juntas à rede", async ({ max, sources, limitHit }) => {
    finishReads([2, 1, 0]);
    const r = await search([main, second, third], new SearchBudget(max));
    expect([r.sources, r.google.mostOpen, r.limitHit]).toEqual([sources, max, limitHit]);
  });

  it("prazo que vence durante a busca do primeiro não pula os que já tinham começado", async () => {
    const deadline = Date.now() + 60_000;
    const google = fakeGoogle(() => vi.spyOn(Date, "now").mockReturnValue(deadline + 1));
    const r = await search([main, second, third, target("Quarto")], new SearchBudget(1), google, { deadline });
    expect(r.skipped).toEqual(["Quarto (Tóquio)"]);
    expect(r.stays[3]).toBeNull();
    expect(r.stays.slice(0, 3).every((s) => s !== null)).toBe(true);
  });

  it("Parar enquanto os bairros esperam a vez: nenhuma busca é gasta", async () => {
    const stop = new AbortController();
    finishReads([2, 1, 0]);
    const held = disk.before!;
    disk.before = async (read) => {
      await held(read);
      if (read === 0) stop.abort();
    };
    const budget = new SearchBudget(1);
    const r = await search([main, second, third], budget, fakeGoogle(), { signal: stop.signal });
    expect([budget.used, r.google.areas, r.sources]).toEqual([0, [], [null, null, null]]);
  });
});
