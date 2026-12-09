import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fixture from "./__fixtures__/google_hotels.json";
import { SearchBudget } from "./serpapi";
import parkingFixture from "./__fixtures__/google_hotels_parking.json";
import { findStays, PARKING_LOOKUP_CAP_MS, parkingOf, satisfiesParking } from "./stays";
import { resetServerHealth } from "../tools/places";

let dir: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "stays-test-"));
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

const q = {
  area: "Boa Viagem",
  city: "Recife",
  latitude: -8.1203,
  longitude: -34.9005,
  checkIn: "2026-11-10",
  checkOut: "2026-11-12",
  adults: 2,
  children: 0,
  childrenAges: [] as number[],
  type: "hotel" as const,
  currency: "BRL",
  targetNightly: { low: 100, high: 150 },
};

const ctx = (fetchImpl: typeof fetch) => ({
  budget: new SearchBudget(10),
  fetchImpl,
  cacheDir: join(dir, "cache"),
  usageFile: join(dir, "usage.json"),
});

const jsonFetch = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
const urls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String(c[0]));

describe("findStays (Google Hotels)", () => {
  it("devolve até 3 estadias com diária, nota e link; a primeira está na faixa", async () => {
    const f = jsonFetch(fixture);
    const r = await findStays(q, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("google");
    expect(r.fetchedAt).toBeTruthy();
    expect(r.stays).toHaveLength(3);
    for (const s of r.stays) {
      expect(s.nightly).toBeDefined();
      expect(s.rating).toBeGreaterThan(0);
      expect(s.link).toBeTruthy();
      expect(s.source).toBe("google");
    }
    const first = r.stays[0];
    expect(first.nightly!.low).toBeGreaterThanOrEqual(70);
    expect(first.nightly!.high).toBeLessThanOrEqual(195);
    expect(first.nightly!.low).toBe(first.nightly!.high);
    expect(first.total).toEqual({ low: 280, high: 280 });
    const u = new URL(urls(f)[0]);
    expect(u.searchParams.get("engine")).toBe("google_hotels");
    expect(u.searchParams.get("q")).toBe("Boa Viagem, Recife");
    expect(u.searchParams.get("currency")).toBe("BRL");
    expect(u.searchParams.get("hl")).toBe("pt-BR");
    expect(u.searchParams.get("gl")).toBe("br");
    expect(u.searchParams.has("vacation_rentals")).toBe(false);
    expect(u.searchParams.has("children_ages")).toBe(false);
  });

  it("marca o café da manhã pelas comodidades", async () => {
    const r = await findStays(q, ctx(jsonFetch(fixture) as unknown as typeof fetch));
    const byName = Object.fromEntries(r.stays.map((s) => [s.name, s]));
    expect(byName["Hotel Mar Azul"].breakfast).toBe(true);
    expect(byName["Le Sabot Ubud"].breakfast).toBe(false);
  });

  it('breakfast "required" mantém só as estadias com café', async () => {
    const r = await findStays({ ...q, breakfast: "required" }, ctx(jsonFetch(fixture) as unknown as typeof fetch));
    expect(r.stays.map((s) => s.name).sort()).toEqual(["Hotel Mar Azul", "The Ritz-Carlton, Bali"]);
    expect(r.stays.every((s) => s.breakfast)).toBe(true);
  });

  it('breakfast "required" não zera a lista quando ninguém tem café', async () => {
    const semCafe = { properties: fixture.properties.slice(0, 2) };
    const r = await findStays({ ...q, breakfast: "required" }, ctx(jsonFetch(semCafe) as unknown as typeof fetch));
    expect(r.stays).toHaveLength(2);
  });

  it('breakfast "nice" favorece estadia com café entre opções parecidas na faixa', async () => {
    const empates = {
      properties: [
        { name: "Sem Café", rate_per_night: { extracted_lowest: 120 }, overall_rating: 4.4, reviews: 120, amenities: ["Free Wi-Fi"] },
        { name: "Com Café", rate_per_night: { extracted_lowest: 125 }, overall_rating: 4.4, reviews: 100, amenities: ["Breakfast included"] },
      ],
    };
    const r = await findStays({ ...q, breakfast: "nice" }, ctx(jsonFetch(empates) as unknown as typeof fetch));
    expect(r.stays[0].name).toBe("Com Café");
  });

  it('type "apartment" pede vacation_rentals=true; crianças vão em children_ages separado por vírgula', async () => {
    const f = jsonFetch(fixture);
    await findStays({ ...q, type: "apartment", children: 2, childrenAges: [4, 9] }, ctx(f as unknown as typeof fetch));
    const u = new URL(urls(f)[0]);
    expect(u.searchParams.get("vacation_rentals")).toBe("true");
    expect(u.searchParams.get("children")).toBe("2");
    expect(u.searchParams.get("children_ages")).toBe("4,9");
  });

  it('hostel e pousada entram na consulta e mudam a chave do cache; hotel fica como está', async () => {
    const f = jsonFetch(fixture);
    const c = ctx(f as unknown as typeof fetch);
    await findStays({ ...q, type: "hotel" }, c);
    await findStays({ ...q, type: "hostel" }, c);
    await findStays({ ...q, type: "guesthouse" }, c);
    // a mesma consulta de novo vem do cache: sem nova busca
    await findStays({ ...q, type: "hostel" }, c);
    const qs = urls(f).map((x) => new URL(x).searchParams);
    expect(qs.map((p) => p.get("q"))).toEqual(["Boa Viagem, Recife", "hostel, Boa Viagem, Recife", "pousada, Boa Viagem, Recife"]);
    expect(qs.every((p) => !p.has("vacation_rentals"))).toBe(true);
  });

  it("extrai image, prioriza hotéis com preço e multiplica quartos para grupos 4+ em hotel", async () => {
    const groupData = {
      properties: [
        { name: "Sem Preço Top", overall_rating: 4.9, reviews: 9000, amenities: ["Free Wi-Fi"], images: [{ thumbnail: "https://img.example/1.jpg" }] },
        {
          name: "Hotel Com Preço",
          rate_per_night: { extracted_lowest: 200 },
          total_rate: { extracted_lowest: 400 },
          overall_rating: 4.5,
          reviews: 300,
          amenities: ["Free Wi-Fi"],
          images: [{ thumbnail: "https://img.example/2.jpg" }],
        },
      ],
    };
    const f = jsonFetch(groupData);
    const r = await findStays({ ...q, adults: 6, targetNightly: { low: 500, high: 700 } }, ctx(f as unknown as typeof fetch));
    const u = new URL(urls(f)[0]);
    expect(u.searchParams.get("adults")).toBe("2");
    expect(r.stays[0].name).toBe("Hotel Com Preço");
    expect(r.stays[0].nightly).toEqual({ low: 600, high: 600 });
    expect(r.stays[0].total).toEqual({ low: 1200, high: 1200 });
    expect(r.stays[0].image).toBe("https://img.example/2.jpg");
  });
});

describe("findStays (reserva OpenStreetMap)", () => {
  const osm = {
    elements: [
      { type: "node", id: 1, lat: -8.12, lon: -34.9, tags: { name: "Hotel Praia", tourism: "hotel" } },
      { type: "way", id: 2, center: { lat: -8.121, lon: -34.901 }, tags: { name: "Pousada Sol", tourism: "guest_house" } },
    ],
  };

  it("sem chave, usa o OSM com a diária-alvo e source osm", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = jsonFetch(osm);
    const r = await findStays(q, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("osm");
    expect(r.stays).toHaveLength(2);
    for (const s of r.stays) {
      expect(s.source).toBe("osm");
      expect(s.nightly).toEqual(q.targetNightly);
      expect(s.amenities).toEqual([]);
    }
    expect(urls(f)[0]).toContain("overpass");
    const body = decodeURIComponent(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toContain("hotel|guest_house|hostel|apartment");
    expect(body).toContain("around:1000,");
  });

  it("OSM prioriza o tipo pedido e estadias com site ou estrelas antes da distância", async () => {
    delete process.env.SERP_API_API_KEY;
    const mixed = {
      elements: [
        { type: "node", id: 1, lat: -8.1203, lon: -34.9005, tags: { name: "Hotel Vizinho", tourism: "hotel" } },
        { type: "node", id: 2, lat: -8.124, lon: -34.904, tags: { name: "Pousada Básica", tourism: "guest_house" } },
        { type: "node", id: 3, lat: -8.126, lon: -34.906, tags: { name: "Pousada Charme", tourism: "guest_house", website: "https://pousada.example" } },
      ],
    };
    const r = await findStays({ ...q, type: "guesthouse" }, ctx(jsonFetch(mixed) as unknown as typeof fetch));
    expect(r.stays.map((s) => s.name)).toEqual(["Pousada Charme", "Pousada Básica", "Hotel Vizinho"]);
  });

  it("properties vazio cai na reserva do OSM", async () => {
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("serpapi.com")
        ? new Response(JSON.stringify({ properties: [] }), { status: 200 })
        : new Response(JSON.stringify(osm), { status: 200 }),
    );
    const r = await findStays(q, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("osm");
    expect(r.stays).toHaveLength(2);
  });

  it("sem Google e sem OSM: lista vazia, estimativa e nota", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = vi.fn(async () => new Response("", { status: 503 }));
    const r = await findStays(q, ctx(f as unknown as typeof fetch));
    expect(r.stays).toEqual([]);
    expect(r.source).toBe("estimate");
    expect(r.note).toBeTruthy();
  });

  it("ctx.overpassOpts chega ao Overpass: prazo vencido não chega a consultar", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = jsonFetch(osm);
    const r = await findStays(q, { ...ctx(f as unknown as typeof fetch), overpassOpts: { deadline: Date.now() - 1 } });
    expect(f).not.toHaveBeenCalled();
    expect(r.source).toBe("estimate");
  });

  it("diz o motivo quando o Google falhou (reason)", async () => {
    delete process.env.SERP_API_API_KEY;
    const r = await findStays(q, ctx(jsonFetch(osm) as unknown as typeof fetch));
    expect(r.reason).toBe("no-key");
    const b = new SearchBudget(0);
    const r2 = await findStays(q, { ...ctx(jsonFetch(osm) as unknown as typeof fetch), budget: b });
    expect(r2.reason).toBe("no-key");
    process.env.SERP_API_API_KEY = "segredo123";
    const r3 = await findStays(q, { ...ctx(jsonFetch(osm) as unknown as typeof fetch), budget: b });
    expect(r3.reason).toBe("budget");
    const ok = await findStays(q, ctx(jsonFetch(fixture) as unknown as typeof fetch));
    expect(ok.reason).toBeUndefined();
  });

  it("gera justificativa factual (why) para cada hotel com base no orçamento, café e bairro", async () => {
    const data = {
      properties: [
        {
          name: "Grand Alpino",
          rate_per_night: { extracted_lowest: 130 },
          overall_rating: 4.7,
          reviews: 420,
          amenities: ["Breakfast included", "Free parking"],
        },
      ],
    };
    const r = await findStays({ ...q, breakfast: "nice", area: "Centro", children: 1, childrenAges: [10] }, ctx(jsonFetch(data) as unknown as typeof fetch));
    expect(r.stays[0].why).toContain("café da manhã incluso");
    expect(r.stays[0].why).toContain("dentro da sua faixa de diária");
    expect(r.stays[0].why).toContain("Centro");
  });
});

describe("findStays em inglês", () => {
  it("pede resultados em inglês (hl=en), mantém o mercado (gl=br) e escreve o motivo em inglês", async () => {
    const f = jsonFetch(fixture);
    const r = await findStays({ ...q, type: "guesthouse" }, { ...ctx(f as unknown as typeof fetch), locale: "en" });
    const u = new URL(urls(f)[0]);
    expect(u.searchParams.get("hl")).toBe("en");
    expect(u.searchParams.get("gl")).toBe("br");
    expect(u.searchParams.get("q")).toMatch(/^guesthouse, /);
    expect(r.stays.every((s) => !/[ãõçáéíóúâêôà]/i.test(s.why ?? ""))).toBe(true);
  });
  it("em português tudo continua como antes", async () => {
    const f = jsonFetch(fixture);
    await findStays({ ...q, type: "guesthouse" }, ctx(f as unknown as typeof fetch));
    const u = new URL(urls(f)[0]);
    expect(u.searchParams.get("hl")).toBe("pt-BR");
    expect(u.searchParams.get("q")).toMatch(/^pousada, /);
  });
});

describe("parkingOf / satisfiesParking", () => {
  it("reconhece estacionamento e ignora frases negativas", () => {
    expect(parkingOf(["Free parking", "Wi-Fi"])).toBe("onsite");
    expect(parkingOf(["Estacionamento pago"])).toBe("onsite");
    // negativas: "none" (confirmadamente não tem), nunca "onsite"
    expect(parkingOf(["No parking"])).toBe("none");
    expect(parkingOf(["Sem estacionamento"])).toBe("none");
    expect(parkingOf([])).toBeUndefined();
    expect(parkingOf(["Wi-Fi"])).toBeUndefined();
    expect(parkingOf(["Não há estacionamento"])).toBe("none");
    expect(parkingOf(["Parking not available"])).toBe("none");
    expect(parkingOf(["Estacionamento não disponível"])).toBe("none");
  });
  it("onsite só com onsite; nearby com onsite ou nearby; ausente nunca cumpre", () => {
    expect(satisfiesParking({ parking: "onsite" }, "onsite")).toBe(true);
    expect(satisfiesParking({ parking: "nearby" }, "onsite")).toBe(false);
    expect(satisfiesParking({ parking: "nearby" }, "nearby")).toBe(true);
    expect(satisfiesParking({ parking: "onsite" }, "nearby")).toBe(true);
    expect(satisfiesParking({}, "nearby")).toBe(false);
    expect(satisfiesParking({ parking: "none" }, "nearby")).toBe(false);
  });
});

describe("findStays com estacionamento", () => {
  const fx = parkingFixture;
  it("onsite: mantém só quem tem estacionamento no local, mesmo com nota menor", async () => {
    const r = await findStays({ ...q, parking: "onsite" }, ctx(jsonFetch(fx) as unknown as typeof fetch));
    expect(r.stays[0].parking).toBe("onsite");
    expect(r.stays.map((s) => s.name)).toEqual(["Hotel Com Vaga"]);
  });
  it("onsite: sem nenhum que cumpra, não fica vazio", async () => {
    const semVaga = { properties: fx.properties.filter((p) => p.name !== "Hotel Com Vaga") };
    const r = await findStays({ ...q, parking: "onsite" }, ctx(jsonFetch(semVaga) as unknown as typeof fetch));
    expect(r.stays.length).toBeGreaterThan(0);
    expect(r.stays.every((s) => s.parking !== "onsite")).toBe(true);
  });
  it('onsite sem ninguém que cumpra: "não confirmado" vem antes de "não tem", mesmo com nota menor', async () => {
    const semVaga = { properties: fx.properties.filter((p) => p.name !== "Hotel Com Vaga") };
    const r = await findStays({ ...q, parking: "onsite" }, ctx(jsonFetch(semVaga) as unknown as typeof fetch));
    expect(r.stays.map((s) => [s.name, s.parking])).toEqual([
      ["Hotel Longe", undefined],
      ["Hotel Sem Vaga", "none"],
    ]);
    expect(r.stays[1].why).not.toMatch(/estacionamento/);
  });
  it("nearby: estacionamento público a ~200 m marca o hotel e ele entra no pool", async () => {
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("serpapi.com")
        ? new Response(JSON.stringify(fx), { status: 200 })
        : new Response(JSON.stringify({ elements: [{ type: "node", id: 9, lat: -8.1221, lon: -34.9005, tags: { amenity: "parking" } }] }), { status: 200 }),
    );
    const sem = { properties: fx.properties.filter((p) => p.name !== "Hotel Com Vaga") };
    const f2 = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("serpapi.com")
        ? new Response(JSON.stringify(sem), { status: 200 })
        : new Response(JSON.stringify({ elements: [{ type: "node", id: 9, lat: -8.1221, lon: -34.9005, tags: { amenity: "parking" } }] }), { status: 200 }),
    );
    const r = await findStays({ ...q, parking: "nearby" }, ctx(f2 as unknown as typeof fetch));
    expect(r.stays.map((s) => s.name)).toEqual(["Hotel Sem Vaga"]);
    expect(r.stays[0].parking).toBe("nearby");
    const r2 = await findStays({ ...q, parking: "nearby" }, { ...ctx(f as unknown as typeof fetch), cacheDir: join(dir, "c2") });
    expect(r2.stays.map((s) => s.name).sort()).toEqual(["Hotel Com Vaga", "Hotel Sem Vaga"]);
  });
  it("nearby: Overpass falhando não derruba a busca nem marca nearby", async () => {
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("serpapi.com") ? new Response(JSON.stringify(fx), { status: 200 }) : new Response("", { status: 500 }),
    );
    const r = await findStays({ ...q, parking: "nearby" }, ctx(f as unknown as typeof fetch));
    expect(r.stays.length).toBeGreaterThan(0);
    expect(r.stays.every((s) => s.parking !== "nearby")).toBe(true);
  });
  it("nearby: fetch do Overpass lançando AbortError (searchOverpass trata) não derruba a busca nem marca nearby", async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("serpapi.com")) return new Response(JSON.stringify(fx), { status: 200 });
      throw new DOMException("abort", "AbortError");
    });
    const r = await findStays({ ...q, parking: "nearby" }, ctx(f as unknown as typeof fetch));
    expect(r.stays.length).toBeGreaterThan(0);
    expect(r.stays.every((s) => s.parking !== "nearby")).toBe(true);
  });
  it("nearby: a consulta de estacionamentos exclui acesso privativo, de clientes, moradores, permissão, carga e funcionários", async () => {
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("serpapi.com") ? new Response(JSON.stringify(fx), { status: 200 }) : new Response(JSON.stringify({ elements: [] }), { status: 200 }),
    );
    await findStays({ ...q, parking: "nearby" }, ctx(f as unknown as typeof fetch));
    const call = (f.mock.calls as unknown as [string, RequestInit][]).find(([u]) => !String(u).includes("serpapi.com"));
    const body = decodeURIComponent(String(call?.[1].body));
    expect(body).toContain('["amenity"="parking"]["access"!~"^(private|no|customers|residents|permit|delivery|employees|staff)$"]');
  });
  it("nearby: a consulta de estacionamentos começa antes do Google responder (correm juntas)", async () => {
    const order: string[] = [];
    let serpCalled!: () => void;
    const serpStarted = new Promise<void>((r) => (serpCalled = r));
    const f = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("serpapi.com")) {
        order.push("serpapi");
        serpCalled();
        return new Response(JSON.stringify(fx), { status: 200 });
      }
      order.push("overpass");
      // só responde depois que o Google foi chamado: em série, o Overpass nem teria começado
      await serpStarted;
      return new Response(JSON.stringify({ elements: [{ type: "node", id: 9, lat: -8.1221, lon: -34.9005, tags: { amenity: "parking" } }] }), { status: 200 });
    });
    const r = await findStays({ ...q, parking: "nearby" }, ctx(f as unknown as typeof fetch));
    expect(order).toEqual(["overpass", "serpapi"]);
    expect(r.stays.find((s) => s.name === "Hotel Sem Vaga")?.parking).toBe("nearby");
  });
  it("nearby: todos com estacionamento no local, não espera o Overpass", async () => {
    const todosComVaga = { properties: fx.properties.filter((p) => p.name === "Hotel Com Vaga") };
    const f = vi.fn((url: string | URL | Request) =>
      String(url).includes("serpapi.com")
        ? Promise.resolve(new Response(JSON.stringify(todosComVaga), { status: 200 }))
        : new Promise<Response>(() => {}), // nunca responde, nem com o sinal
    );
    const r = await findStays({ ...q, parking: "nearby" }, ctx(f as unknown as typeof fetch));
    expect(r.stays.map((s) => s.name)).toEqual(["Hotel Com Vaga"]);
  });
  it("nearby: Overpass lento além do teto não segura o resultado", async () => {
    expect(PARKING_LOOKUP_CAP_MS).toBe(5000);
    const f = vi.fn((url: string | URL | Request) =>
      String(url).includes("serpapi.com")
        ? Promise.resolve(new Response(JSON.stringify(fx), { status: 200 }))
        : new Promise<Response>(() => {}), // nunca responde, nem com o sinal
    );
    const r = await findStays({ ...q, parking: "nearby" }, { ...ctx(f as unknown as typeof fetch), parkingCapMs: 20 });
    expect(r.source).toBe("google");
    expect(r.stays.length).toBeGreaterThan(0);
    expect(r.stays.every((s) => s.parking !== "nearby")).toBe(true);
  });
  it("nearby no fallback OSM: hotel perto de estacionamento vem primeiro e marcado", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = decodeURIComponent(String(init?.body));
      return new Response(
        JSON.stringify(
          body.includes('"amenity"="parking"')
            ? { elements: [{ type: "node", id: 9, lat: -8.1262, lon: -34.906, tags: { amenity: "parking" } }] }
            : {
                elements: [
                  { type: "node", id: 1, lat: -8.1203, lon: -34.9005, tags: { name: "Hotel Vizinho", tourism: "hotel", website: "https://a.example" } },
                  { type: "node", id: 3, lat: -8.126, lon: -34.906, tags: { name: "Hotel Distante", tourism: "hotel" } },
                ],
              },
        ),
        { status: 200 },
      );
    });
    const r = await findStays({ ...q, parking: "nearby" }, ctx(f as unknown as typeof fetch));
    expect(r.source).toBe("osm");
    expect(r.stays.map((s) => s.name)).toEqual(["Hotel Distante", "Hotel Vizinho"]);
    expect(r.stays[0].parking).toBe("nearby");
    expect(r.stays[1].parking).toBeUndefined();
  });
});
