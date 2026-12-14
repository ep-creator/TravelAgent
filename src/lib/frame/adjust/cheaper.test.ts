import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TravelerProfile } from "@/lib/profile";
import { SearchBudget } from "@/lib/sources/serpapi";
import type { Stay } from "@/lib/sources/stays";
import { resetServerHealth } from "@/lib/tools/places";
import { exampleFrame } from "../__fixtures__/frame";
import { plannerMock } from "../__fixtures__/plan";
import { adjustFrame } from "../adjust";
import type { FramePlan } from "../rules";
import { TripFrameSchema, type Base, type TripFrame } from "../schema";
import type { AdjustOptions } from "./context";
import { planFromFrame } from "./recheck";

/** "Deixar mais barato": a planejadora e a busca são simuladas; nada sai para a rede. */

const profile: TravelerProfile = {
  destination: { name: "Portugal", country: "Portugal", latitude: 39.6, longitude: -8, kind: "country" },
  origin: "Recife",
  inferred: [],
};

const stay = (name: string, price: number, extra: Partial<Stay> = {}): Stay => ({
  name,
  nightly: { low: price, high: price },
  amenities: [],
  breakfast: false,
  source: "google",
  ...extra,
});

/** Lisboa (Baixa, hotel de 600) e Porto (Ribeira, hotel de 450). */
function frameOf(lisbon: Partial<Base> = {}, extra: Partial<TripFrame> = {}): TripFrame {
  const f = exampleFrame();
  f.bases[0].areas[0].stays = [stay("Hotel Baixa Sol", 600)];
  f.bases[1].areas[0].stays = [stay("Pousada da Ribeira", 450)];
  f.bases[0] = { ...f.bases[0], ...lisbon };
  return { ...f, ...extra };
}

const area = (name: string) => ({ name, latitude: 38.73, longitude: -9.13, why: "mais barato" });
const withStays = (name: string, stays: Stay[]) => ({ ...area(name), stays });

/** O plano igual ao do esqueleto, com outro bairro na frente nas cidades pedidas. */
function planWith(frame: TripFrame, first: Record<string, string>): FramePlan {
  const plan = planFromFrame(frame);
  return { ...plan, bases: plan.bases.map((b) => (first[b.name] ? { ...b, areas: [area(first[b.name]), ...b.areas] } : b)) };
}

type Hotel = { name: string; price?: number; amenities?: string[] };

/** SerpApi e Overpass simulados: `hotels` por bairro; `osm` são nomes que o mapa aberto devolve (sem preço). */
function fakeSearch(hotels: Record<string, Hotel[]>, o: { fail?: "network" | "quota"; osm?: string[] } = {}) {
  const searched: URLSearchParams[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (!url.includes("serpapi.com")) {
      const elements = (o.osm ?? []).map((name, id) => ({ type: "node", id, lat: 38.73, lon: -9.13, tags: { name, tourism: "hotel" } }));
      return new Response(JSON.stringify({ elements }), { status: 200 });
    }
    const params = new URL(url).searchParams;
    searched.push(params);
    if (o.fail === "network") throw new Error("sem rede");
    if (o.fail === "quota") return new Response("{}", { status: 429 });
    const name = (params.get("q") ?? "").split(", ")[0];
    const properties = (hotels[name] ?? []).map((h) => ({
      name: h.name,
      amenities: h.amenities ?? [],
      ...(h.price !== undefined && { rate_per_night: { extracted_lowest: h.price } }),
    }));
    return new Response(JSON.stringify({ properties }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, searched, queries: () => searched.map((p) => p.get("q")) };
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cheaper-test-"));
  vi.stubEnv("SERP_API_API_KEY", "chave-de-teste");
  resetServerHealth();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const cheaper = (frame: TripFrame, plan: FramePlan, search: ReturnType<typeof fakeSearch>, o: Partial<AdjustOptions> = {}) =>
  adjustFrame(frame, { kind: "cheaper" }, {
    profile,
    userTexts: [],
    model: plannerMock(plan),
    fetchImpl: search.fetchImpl,
    cacheDir: join(dir, "cache"),
    usageFile: join(dir, "usage.json"),
    ...o,
  });

/** A hospedagem em uso: "bairro / hotel". */
const using = (b: Base) => `${b.areas[b.chosenArea].name} / ${b.chosenStay === null ? "-" : b.areas[b.chosenArea].stays[b.chosenStay].name}`;

describe("cheaper: bairro novo", () => {
  it("com hotel mais barato: busca só esse bairro, e ele vira o escolhido com o hotel e o preço da fonte", async () => {
    const f = frameOf();
    const before = structuredClone(f);
    const search = fakeSearch({ Arroios: [{ name: "Arroios Caro", price: 550 }, { name: "Arroios Inn", price: 300 }] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), search);
    expect(search.queries()).toEqual(["Arroios, Lisboa"]);
    expect([search.searched[0].get("check_in_date"), search.searched[0].get("check_out_date")]).toEqual(["2026-11-10", "2026-11-13"]);
    expect(using(next.bases[0])).toBe("Arroios / Arroios Inn");
    expect(next.bases[0].areas[0].stays.find((s) => s.name === "Arroios Inn")).toMatchObject({ nightly: { low: 300, high: 300 }, source: "google" });
    // o bairro de antes continua como opção; a outra cidade e as noites não mudam
    expect(next.bases[0].areas.slice(1)).toEqual(before.bases[0].areas);
    expect(next.bases[1]).toEqual(before.bases[1]);
    expect(next.bases.map((b) => b.nights)).toEqual([3, 2]);
    expect(next.budget.total.high).toBeLessThan(before.budget.total.high);
    expect(next.notes).toEqual([]);
    expect(f).toEqual(before);
    expect(() => TripFrameSchema.parse(next)).not.toThrow();
  });

  it.each([
    ["mais caro", { Arroios: [{ name: "Arroios Palace", price: 900 }] }, {}, "Deixar mais barato: a hospedagem em Arroios (Lisboa) não saiu mais barata que a de agora; não troquei o bairro."],
    ["com o mesmo preço", { Arroios: [{ name: "Arroios Igual", price: 600 }] }, {}, "Deixar mais barato: a hospedagem em Arroios (Lisboa) não saiu mais barata que a de agora; não troquei o bairro."],
    ["sem hotel", {}, {}, "Deixar mais barato: não consegui achar hospedagem em Arroios (Lisboa); não troquei o bairro."],
    ["com busca que falha", {}, { fail: "network" as const }, "Deixar mais barato: não consegui achar hospedagem em Arroios (Lisboa); não troquei o bairro."],
    ["sem cota, só com hotéis do mapa aberto", {}, { fail: "quota" as const, osm: ["Hotel do Mapa"] }, "Deixar mais barato: não achei preço confirmado em Arroios (Lisboa); não troquei o bairro."],
    ["com hotel sem preço", { Arroios: [{ name: "Sem Preço" }] }, {}, "Deixar mais barato: não achei preço confirmado em Arroios (Lisboa); não troquei o bairro."],
  ])("%s: mantém o que estava e avisa", async (_, hotels, o, note) => {
    const f = frameOf();
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), fakeSearch(hotels, o));
    expect(next.bases).toEqual(f.bases);
    expect(next.notes).toEqual([note]);
  });

  it("estimativa do mapa aberto nunca conta como mais barata, mesmo abaixo do preço de agora", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 5000)])] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), fakeSearch({}, { osm: ["Hotel do Mapa"] }));
    expect(using(next.bases[0])).toBe("Baixa / Hotel Baixa Sol");
    expect(next.notes).toEqual([expect.stringContaining("não achei preço confirmado")]);
  });

  it("sem hotel escolhido, compara com a estimativa em uso", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [])], chosenStay: null }); // estimativa: 400 a 600
    const plan = planWith(f, { Lisboa: "Arroios" });
    expect(using((await cheaper(f, plan, fakeSearch({ Arroios: [{ name: "Inn", price: 390 }] }))).bases[0])).toBe("Arroios / Inn");
    const kept = await cheaper(f, plan, fakeSearch({ Arroios: [{ name: "Inn", price: 500 }] }), { cacheDir: join(dir, "outro") });
    expect(kept.bases).toEqual(f.bases);
    expect(kept.notes).toHaveLength(1);
  });

  it("planejadora que não devolve bairro nenhum: não busca nem avisa", async () => {
    const f = frameOf();
    const plan = planFromFrame(f);
    plan.bases[0].areas = [];
    const search = fakeSearch({});
    const next = await cheaper(f, plan, search);
    expect(search.searched).toHaveLength(0);
    expect(next.bases).toEqual(f.bases);
    expect(next.notes).toEqual([]);
  });
});

describe("cheaper: bairro que já existe", () => {
  const twoAreas = (second: Stay[]) => frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 600)]), withStays("Graça", second)] });

  it("sem hotéis: busca antes de desistir, sem repetir o bairro", async () => {
    const f = twoAreas([]);
    const search = fakeSearch({ Graça: [{ name: "Graça Inn", price: 350 }] });
    const next = await cheaper(f, planWith(f, { Lisboa: "graca" }), search);
    expect(search.queries()).toEqual(["Graça, Lisboa"]);
    expect(next.bases[0].areas.map((a) => a.name)).toEqual(["Baixa", "Graça"]);
    expect(using(next.bases[0])).toBe("Graça / Graça Inn");
  });

  it("sem hotéis e a busca não acha: fica como estava e avisa", async () => {
    const f = twoAreas([]);
    const next = await cheaper(f, planWith(f, { Lisboa: "Graça" }), fakeSearch({}));
    expect(next.bases).toEqual(f.bases);
    expect(next.notes).toEqual(["Deixar mais barato: não consegui achar hospedagem em Graça (Lisboa); não troquei o bairro."]);
  });

  it("com hotéis mais caros: não busca, não troca e avisa", async () => {
    const f = twoAreas([stay("Graça Palace", 900)]);
    const search = fakeSearch({});
    const next = await cheaper(f, planWith(f, { Lisboa: "Graça" }), search);
    expect(search.searched).toHaveLength(0);
    expect(next.bases).toEqual(f.bases);
    expect(next.notes).toEqual([expect.stringContaining("Graça (Lisboa) não saiu mais barata")]);
  });

  it("já escolhido: não busca e fica com o hotel mais barato dele, sem aviso", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 600), stay("Baixa Inn", 420)])] });
    const search = fakeSearch({});
    const next = await cheaper(f, planFromFrame(f), search);
    expect(search.searched).toHaveLength(0);
    expect(using(next.bases[0])).toBe("Baixa / Baixa Inn");
    expect(next.notes).toEqual([]);
  });

  it("já escolhido e sem hotéis: busca nele", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [])], chosenStay: null });
    const search = fakeSearch({ Baixa: [{ name: "Baixa Inn", price: 300 }] });
    const next = await cheaper(f, planFromFrame(f), search);
    expect(search.queries()).toEqual(["Baixa, Lisboa"]);
    expect(using(next.bases[0])).toBe("Baixa / Baixa Inn");
    expect(next.bases[0].areas).toHaveLength(1);
  });

  it("o bairro novo precisa vencer o hotel mais barato do bairro de agora, não só o escolhido", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 600), stay("Baixa Inn", 420)])] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 500 }] }));
    expect(using(next.bases[0])).toBe("Baixa / Baixa Inn");
    expect(next.notes).toHaveLength(1);
  });
});

describe("cheaper: prazo, cancelamento e limite", () => {
  it("sem tempo: não busca, mantém e avisa", async () => {
    const f = frameOf();
    const search = fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), search, { deadlineMs: 0 });
    expect(search.searched).toHaveLength(0);
    expect(next.bases).toEqual(f.bases);
    expect(next.notes).toEqual(["Deixar mais barato: não deu para buscar hospedagem em Arroios (Lisboa) agora; não troquei o bairro."]);
  });

  it("cancelada durante a busca: nada é trocado", async () => {
    const f = frameOf();
    const stop = new AbortController();
    const search = fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }] });
    const fetchImpl = (async (...a: Parameters<typeof fetch>) => {
      stop.abort();
      return search.fetchImpl(...a);
    }) as typeof fetch;
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), search, { fetchImpl, signal: stop.signal });
    expect(next.bases).toEqual(f.bases);
  });

  it("mais de uma cidade: uma busca por cidade, e cada uma é decidida sozinha", async () => {
    const f = frameOf();
    const search = fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }], Bonfim: [{ name: "Bonfim Palace", price: 800 }] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios", Porto: "Bonfim" }), search);
    expect(search.queries().sort()).toEqual(["Arroios, Lisboa", "Bonfim, Porto"]);
    expect(next.bases.map(using)).toEqual(["Arroios / Arroios Inn", "Ribeira / Pousada da Ribeira"]);
    expect(next.notes).toEqual(["Deixar mais barato: a hospedagem em Bonfim (Porto) não saiu mais barata que a de agora; não troquei o bairro."]);
  });

  it("o teto de buscas do pedido vale: a cidade que ficou sem busca não muda e avisa", async () => {
    const f = frameOf();
    const search = fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }], Bonfim: [{ name: "Bonfim Inn", price: 200 }] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios", Porto: "Bonfim" }), search, { budget: new SearchBudget(1) });
    expect(search.searched).toHaveLength(1);
    expect(next.notes).toHaveLength(1);
    expect(next.bases.filter((b, i) => using(b) !== using(f.bases[i]))).toHaveLength(1);
  });

  it("cidade nova no mesmo plano: a hospedagem dela é buscada e as duas respostas não se misturam", async () => {
    const f = frameOf();
    const plan = planWith(f, { Lisboa: "Arroios" });
    plan.bases[0].nights = 2;
    plan.bases.splice(1, 0, { ...plan.bases[0], name: "Coimbra", latitude: 40.2, longitude: -8.42, nights: 1, areas: [area("Sé Velha")] });
    const search = fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }], "Sé Velha": [{ name: "Coimbra Inn", price: 200 }] });
    const next = await cheaper(f, plan, search);
    expect(search.queries()).toEqual(["Sé Velha, Coimbra", "Arroios, Lisboa"]);
    expect(next.bases.map(using)).toEqual(["Arroios / Arroios Inn", "Sé Velha / Coimbra Inn", "Ribeira / Pousada da Ribeira"]);
  });
});

describe("cheaper: regra do viajante", () => {
  const garage = { amenities: ["Parking"], parking: "onsite" as const };
  const needsGarage: TravelerProfile = { ...profile, rules: [{ id: "r1", kind: "lodgingParking", parking: "onsite", text: "Só hotel com garagem", source: "chat" }] };

  it("bairro novo em que nenhum hotel cumpre a regra: não escolhe e diz qual regra", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 600, garage)])] });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }] }), { profile: needsGarage });
    expect(next.bases).toEqual(f.bases);
    expect(next.notes).toEqual(["Deixar mais barato: em Arroios (Lisboa), o que é mais barato não tem confirmação de que cumpre a sua regra “Só hotel com garagem”; não escolhi."]);
  });

  it("no bairro de agora, pula o hotel que quebra a regra e fica com o mais barato que cumpre", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 600, garage), stay("Sem Garagem", 200), stay("Com Garagem", 500, garage)])] });
    const next = await cheaper(f, planFromFrame(f), fakeSearch({}), { profile: needsGarage });
    expect(using(next.bases[0])).toBe("Baixa / Com Garagem");
    expect(next.notes).toEqual([]);
  });

  it("no bairro de agora, se só o que quebra a regra é mais barato, mantém e avisa", async () => {
    const f = frameOf({ areas: [withStays("Baixa", [stay("Hotel Baixa Sol", 600, garage), stay("Sem Garagem", 200)])] });
    const next = await cheaper(f, planFromFrame(f), fakeSearch({}), { profile: needsGarage });
    expect(using(next.bases[0])).toBe("Baixa / Hotel Baixa Sol");
    expect(next.notes).toEqual([expect.stringContaining("em Baixa (Lisboa), o que é mais barato não tem confirmação")]);
  });

  it("regras automáticas também valem: café obrigatório e estacionamento da cidade com carro", async () => {
    const f = frameOf();
    const plan = planWith(f, { Lisboa: "Arroios" });
    const search = () => fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }] });
    const breakfast = await cheaper(f, plan, search(), { profile: { ...profile, lodging: { type: "hotel", breakfast: "required" } } });
    expect(breakfast.bases).toEqual(f.bases);
    expect(breakfast.notes).toEqual([expect.stringContaining("“Café da manhã incluso”")]);

    const withCar = { ...f, car: { perBase: { ...f.car.perBase, lisboa: { use: true, why: "serra" } } } };
    const driving: TravelerProfile = { ...profile, driving: "yes" };
    const car = await cheaper(withCar, plan, search(), { profile: driving });
    expect(car.bases).toEqual(f.bases);
    expect(car.notes).toEqual([expect.stringContaining("“Estacionamento perto da hospedagem em Lisboa”")]);
    // regra desligada pela pessoa deixa de valer
    const off = await cheaper(withCar, plan, search(), { profile: { ...driving, rulesOff: ["auto-parking-lisboa"] } });
    expect(using(off.bases[0])).toBe("Arroios / Arroios Inn");
  });

  it("regra presa a outra cidade não impede a troca", async () => {
    const f = frameOf();
    const porto: TravelerProfile = { ...profile, rules: [{ ...needsGarage.rules![0], baseName: "Porto" }] };
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }] }), { profile: porto });
    expect(using(next.bases[0])).toBe("Arroios / Arroios Inn");
  });
});

describe("cheaper: avisos", () => {
  it.each([
    [{ Arroios: [{ name: "Palace", price: 900 }] }, {}, "Making it cheaper: lodging in Arroios (Lisboa) didn't come out cheaper than the current one; I didn't switch neighborhoods."],
    [{}, {}, "Making it cheaper: I couldn't find lodging in Arroios (Lisboa); I didn't switch neighborhoods."],
    [{ Arroios: [{ name: "Sem Preço" }] }, {}, "Making it cheaper: I found no confirmed price in Arroios (Lisboa); I didn't switch neighborhoods."],
    [{}, { deadlineMs: 0 }, "Making it cheaper: I couldn't search for lodging in Arroios (Lisboa) right now; I didn't switch neighborhoods."],
    [
      { Arroios: [{ name: "Inn", price: 300 }] },
      { profile: { ...profile, lodging: { type: "hotel", breakfast: "required" } } as TravelerProfile },
      "Making it cheaper: in Arroios (Lisboa), what is cheaper isn't confirmed to meet your rule “Breakfast included”; I didn't choose it.",
    ],
  ])("em inglês quando o plano está em inglês (%#)", async (hotels, o, note) => {
    const f = frameOf({}, { lang: "en" });
    const next = await cheaper(f, planWith(f, { Lisboa: "Arroios" }), fakeSearch(hotels), o);
    expect(next.notes).toEqual([note]);
  });

  it("um pedido novo troca os avisos do pedido anterior e mantém as outras notas", async () => {
    const f = frameOf({}, { notes: ["Outra nota."] });
    const plan = planWith(f, { Lisboa: "Arroios" });
    const failed = await cheaper(f, plan, fakeSearch({}));
    expect(failed.notes).toHaveLength(2);
    const ok = await cheaper(failed, plan, fakeSearch({ Arroios: [{ name: "Arroios Inn", price: 300 }] }), { cacheDir: join(dir, "outro") });
    expect(using(ok.bases[0])).toBe("Arroios / Arroios Inn");
    expect(ok.notes).toEqual(["Outra nota."]);
  });
});
