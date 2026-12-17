import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetServerHealth } from "@/lib/tools/places";
import { frameBudget } from "@/lib/frame/budget";
import { lodgingTrip, luganodante, routedFetch } from "./__fixtures__/trip";
import { MockLanguageModelV4 } from "ai/test";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { Place } from "@/lib/tools/places";
import { reconcileLodging } from "../lodging";
import { isBreakfastTitle } from "../build/meals";
import type { Trip } from "../schema";
import { applyOps } from "./apply";
import { LONG_OPS, MODEL_OPS, TripOpError, TripOpSchema, type TripOp } from "./ops";
import { dayPlan } from "../days";
import type { PlannedDay } from "../days";
import { createTripStore } from "../store";
import { runOps } from "./service";

const generateDaysMock = vi.hoisted(() => vi.fn());
vi.mock("../build/build", async (orig) => ({ ...(await orig<typeof import("../build/build")>()), generateDays: (...a: unknown[]) => generateDaysMock(...a) }));

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const P = (id: string, name: string, kind: Place["kind"], lat: number, lng: number): Place => ({
  id,
  name,
  kind,
  latitude: lat,
  longitude: lng,
  distanceM: 0,
  area: "Lisboa",
  baseId: "lisboa",
});

const castelo = P("osm:node/1", "Castelo", "sight", 38.7139, -9.1335);
const miradouro = P("osm:node/2", "Miradouro da Graça", "viewpoint", 38.7165, -9.131);
const museu = P("osm:node/3", "Museu", "museum", 38.7, -9.15);

const baseTrip = (): Trip => ({
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { inferred: [], destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14 }, interests: ["arquitetura"] },
  climate: null,
  places: [castelo, miradouro, museu],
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

const modelReturning = (payload: unknown) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    },
  });

const noNet = vi.fn(async () => new Response(JSON.stringify({ elements: [] }))) as unknown as typeof fetch;

describe("applyOps", () => {
  it("aplica um lote [addItem, renameTrip] e devolve um rótulo por operação", async () => {
    const ops: TripOp[] = [
      { kind: "addItem", day: 2, slot: "morning", title: "Café na Baixa", note: "" },
      { kind: "renameTrip", title: "Lisboa de Outono" },
    ];
    const res = await applyOps(baseTrip(), ops, {});
    expect(res.trip.title).toBe("Lisboa de Outono");
    expect(res.trip.days[1].items.map((i) => i.title)).toContain("Café na Baixa");
    expect(res.changes).toEqual([
      { kind: "addItem", label: "Parada adicionada ao dia 2." },
      { kind: "renameTrip", label: "Viagem renomeada." },
    ]);
  });

  it("rotula no idioma da viagem", async () => {
    const res = await applyOps({ ...baseTrip(), lang: "en" }, [{ kind: "renameTrip", title: "Autumn" }], {});
    expect(res.changes[0].label).toBe("Trip renamed.");
  });

  it("lote com a 2ª operação inválida rejeita e não altera a viagem recebida", async () => {
    const t = baseTrip();
    const snapshot = structuredClone(t);
    await expect(
      applyOps(t, [{ kind: "renameTrip", title: "Novo" }, { kind: "removeItem", day: 1, index: 9 }], {}),
    ).rejects.toThrow();
    expect(t).toEqual(snapshot);
  });

  it("swapStop com placeId desconhecido rejeita com TripOpError", async () => {
    await expect(
      applyOps(baseTrip(), [{ kind: "swapStop", day: 1, index: 0, placeId: "osm:node/999", why: "" }], {}),
    ).rejects.toBeInstanceOf(TripOpError);
  });

  it("swapStop com lugar do catálogo troca o item", async () => {
    const res = await applyOps(
      baseTrip(),
      [{ kind: "swapStop", day: 1, index: 0, placeId: museu.id, why: "Mais calmo", tip: "Vá cedo", durationMin: 60 }],
      {},
    );
    expect(res.trip.days[0].items[0]).toMatchObject({ placeId: museu.id, title: "Museu", note: "Mais calmo", tip: "Vá cedo", durationMin: 60 });
    expect(res.changes[0].label).toBe("Parada trocada no dia 1.");
  });

  it("refineDays sem modelo rejeita com TripOpError", async () => {
    await expect(applyOps(baseTrip(), [{ kind: "refineDays", day: 2, instruction: "mais tranquilo" }], {})).rejects.toBeInstanceOf(TripOpError);
  });

  it("refineDays com modelo refaz o dia e devolve o summary", async () => {
    const model = modelReturning({
      summary: "Deixei a tarde mais leve.",
      days: [
        {
          n: 2,
          type: "normal",
          title: "Graça ao entardecer",
          summary: "Miradouro",
          items: [{ slot: "sunset", placeId: miradouro.id, title: "Miradouro da Graça", note: "Luz dourada.", role: "anchor", durationMin: 60, tip: null, price: null }],
        },
      ],
    });
    const t = reconcileLodging(baseTrip());
    const res = await applyOps(t, [{ kind: "refineDays", day: 2, instruction: "mais tranquilo" }], { model, fetchImpl: noNet });
    expect(res.summary).toBe("Deixei a tarde mais leve.");
    expect(res.trip.days[1].title).toBe("Graça ao entardecer");
    expect(res.trip.days[0]).toEqual(t.days[0]);
    expect(res.changes).toEqual([{ kind: "refineDays", label: "Dia 2 ajustado." }]);
  });

  it("refineDays preserva o check-in gerado pelo código no dia refeito (reconcileLodging)", async () => {
    const withLodging = reconcileLodging(baseTrip());
    expect(withLodging.days[0].items.some((i) => i.role === "lodging")).toBe(true);
    const model = modelReturning({
      summary: "Refeito.",
      days: [
        {
          n: 1,
          type: "normal",
          title: "Dia novo",
          summary: "Sem hotel no texto",
          items: [{ slot: "morning", placeId: castelo.id, title: "Castelo", note: "Vista.", role: "anchor", durationMin: null, tip: null, price: null }],
        },
      ],
    });
    const res = await applyOps(withLodging, [{ kind: "refineDays", day: 1, instruction: "mais cultura" }], { model, fetchImpl: noNet });
    expect(res.trip.days[0].title).toBe("Dia novo");
    const lodging = res.trip.days[0].items.filter((i) => i.role === "lodging");
    expect(lodging).toHaveLength(1);
    expect(lodging[0].title).toContain("Hotel Baixa Sol");
  });

  it("refineDays de um dia não devolve o check-in nem o café tirados à mão em outros dias (I1)", async () => {
    const t = lodgingTrip();
    const day1Lodging = t.days[0].items.findIndex((i) => i.role === "lodging");
    const day4Breakfast = t.days[3].items.findIndex((i) => isBreakfastTitle(i.title));
    expect(day1Lodging).toBeGreaterThanOrEqual(0);
    expect(day4Breakfast).toBeGreaterThanOrEqual(0);
    const edited = await applyOps(
      t,
      [
        { kind: "removeItem", day: 1, index: day1Lodging },
        { kind: "removeItem", day: 4, index: day4Breakfast },
      ],
      {},
    );
    const model = modelReturning({
      summary: "Refeito.",
      days: [{ n: 3, type: "normal", title: "Sintra calma", summary: "", items: [{ slot: "morning", placeId: null, title: "Sintra", note: "Palácios.", role: "anchor", durationMin: null, tip: null, price: null }] }],
    });
    const res = await applyOps(edited.trip, [{ kind: "refineDays", day: 3, instruction: "mais calmo" }], { model, fetchImpl: noNet });
    expect(res.trip.days[2].title).toBe("Sintra calma");
    expect(res.trip.days[0].items.some((i) => i.role === "lodging")).toBe(false);
    expect(res.trip.days[3].items.some((i) => isBreakfastTitle(i.title))).toBe(false);
    expect(res.trip.days[0]).toEqual(edited.trip.days[0]);
    expect(res.trip.days[3]).toEqual(edited.trip.days[3]);
    // o dia refeito recebe o café da noite na base
    expect(res.trip.days[2].items[0].title).toBe("Café da manhã no hotel");
  });

  it("refineDays: o modelo que ecoa um check-in antigo não duplica; fica só o gerado, com o hotel atual (I2)", async () => {
    const t = lodgingTrip();
    const model = modelReturning({
      summary: "Refeito.",
      days: [
        {
          n: 1,
          type: "normal",
          title: "Chegada",
          summary: "",
          items: [
            { slot: "afternoon", placeId: null, title: "Check-in: Hotel Velho", note: "Hospedagem.", role: "secondary", durationMin: null, tip: null, price: null },
            { slot: "afternoon", placeId: null, title: "check-in:  hotel velho de novo", note: "", role: "secondary", durationMin: null, tip: null, price: null },
            { slot: "evening", placeId: null, title: "Passeio na Alfama", note: "Fado.", role: "anchor", durationMin: null, tip: null, price: null },
          ],
        },
      ],
    });
    const res = await applyOps(t, [{ kind: "refineDays", day: 1, instruction: "mais fado" }], { model, fetchImpl: noNet });
    const checkIns = res.trip.days[0].items.filter((i) => /^check-in:/i.test(i.title));
    expect(checkIns).toHaveLength(1);
    expect(checkIns[0]).toMatchObject({ role: "lodging", title: "Check-in: Hotel Baixa Sol" });
    // o prompt não mostra o item de hospedagem nem o nome do hotel
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).not.toContain("Hotel Baixa Sol");
    expect(prompt).not.toContain("Check-in");
  });

  it("swapDays com o 1º dia da base: o check-in fica no dia 1 e o café nas manhãs certas (I4)", async () => {
    const t = lodgingTrip();
    expect(t.days[0].items.some((i) => i.role === "lodging")).toBe(true);
    const res = await applyOps(t, [{ kind: "swapDays", dayA: 1, dayB: 2 }], {});
    const [d1, d2] = res.trip.days;
    expect(d1.items.filter((i) => i.role === "lodging").map((i) => i.title)).toEqual(["Check-in: Hotel Baixa Sol"]);
    expect(d2.items.some((i) => i.role === "lodging")).toBe(false);
    expect(d1.items.some((i) => isBreakfastTitle(i.title))).toBe(false);
    expect(d2.items[0].title).toBe("Café da manhã no hotel");
    // os passeios trocaram de dia
    expect(d1.items.some((i) => i.title === "Torre de Belém")).toBe(true);
    expect(d2.items.some((i) => i.title === "Passeio na Alfama")).toBe(true);
  });

  it("item de hospedagem: editar, mover, trocar ou mudar de dia → TripOpError; remover pode (M-e)", async () => {
    const t = lodgingTrip();
    const i = t.days[0].items.findIndex((it) => it.role === "lodging");
    const ops: TripOp[] = [
      { kind: "updateItem", day: 1, index: i, patch: { title: "Outro hotel" } },
      { kind: "moveItem", day: 1, index: i, toIndex: 0 },
      { kind: "moveToDay", fromDay: 1, index: i, toDay: 2 },
      { kind: "swapStop", day: 1, index: i, placeId: "osm:node/1", why: "" },
    ];
    for (const op of ops) {
      await expect(applyOps(t, [op], {})).rejects.toThrow(new TripOpError("Item de hospedagem não pode ser editado; só removido."));
    }
    await expect(applyOps({ ...t, lang: "en" }, [ops[0]], {})).rejects.toThrow("Lodging items can't be edited, only removed.");
    const removed = await applyOps(t, [{ kind: "removeItem", day: 1, index: i }], {});
    expect(removed.trip.days[0].items.some((it) => it.role === "lodging")).toBe(false);
    // mover outro item do dia continua valendo
    const other = t.days[0].items.findIndex((it) => it.role !== "lodging");
    await expect(applyOps(t, [{ kind: "moveItem", day: 1, index: other, toIndex: t.days[0].items.length - 1 }], {})).resolves.toBeTruthy();
  });

  it("signal já abortado rejeita sem aplicar", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const t = baseTrip();
    await expect(applyOps(t, [{ kind: "renameTrip", title: "X" }], { signal: ctrl.signal })).rejects.toBeInstanceOf(TripOpError);
  });

  it("restore não faz parte do catálogo", () => {
    expect(TripOpSchema.safeParse({ kind: "restore", days: [], places: [] }).success).toBe(false);
  });

  it("abortar entre operações rejeita e não devolve nada", async () => {
    const ctrl = new AbortController();
    const ops: TripOp[] = [
      { kind: "renameTrip", title: "A" },
      { kind: "renameTrip", title: "B" },
    ];
    await expect(
      applyOps(baseTrip(), ops, { signal: ctrl.signal, onProgress: (e) => e.op === 0 && ctrl.abort() }),
    ).rejects.toBeInstanceOf(TripOpError);
  });

  it("o signal chega ao modelo no refineDays e abortar durante o ajuste rejeita", async () => {
    const ctrl = new AbortController();
    let seen: AbortSignal | undefined;
    const model = new MockLanguageModelV4({
      doGenerate: async ({ abortSignal }) => {
        seen = abortSignal;
        ctrl.abort();
        return {
          content: [{ type: "text", text: JSON.stringify({ summary: "ok", days: [] }) }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        };
      },
    });
    await expect(
      applyOps(baseTrip(), [{ kind: "refineDays", day: 2, instruction: "mais tranquilo" }], { model, fetchImpl: noNet, signal: ctrl.signal }),
    ).rejects.toThrow();
    expect(seen).toBeDefined();
    expect(seen?.aborted).toBe(true);
  });

  it("não escreve na viagem recebida: congelada em profundidade, lote que falha e lote que passa", async () => {
    const deepFreeze = <T,>(o: T): T => {
      if (o && typeof o === "object" && !Object.isFrozen(o)) {
        Object.freeze(o);
        for (const v of Object.values(o as object)) deepFreeze(v);
      }
      return o;
    };
    const t = deepFreeze(baseTrip());
    const failing = applyOps(t, [{ kind: "renameTrip", title: "Novo" }, { kind: "removeItem", day: 1, index: 9 }], {});
    await expect(failing).rejects.toThrow(/atividade não existe/);
    await expect(failing).rejects.not.toBeInstanceOf(TypeError);
    const ok = await applyOps(
      t,
      [
        { kind: "addItem", day: 2, slot: "morning", title: "Café", note: "" },
        { kind: "swapStop", day: 1, index: 0, placeId: museu.id, why: "x" },
        { kind: "renameTrip", title: "Novo" },
      ],
      {},
    );
    expect(ok.trip.title).toBe("Novo");
    expect(t.title).toBeUndefined();
  });
});

describe("applyOps: operações de esqueleto", () => {
  let dir: string;
  let savedKey: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "skeleton-ops-"));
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
  const ctx = (f?: unknown) => ({ fetchImpl: f as typeof fetch, cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") });
  const plainItems = (t: Trip, base: string) => t.days.filter((d) => d.base === base).map((d) => d.items.filter((i) => i.role !== "lodging" && i.role !== "meal"));
  const lodgingTitles = (t: Trip, base: string) => t.days.filter((d) => d.base === base).flatMap((d) => d.items.filter((i) => i.role === "lodging").map((i) => i.title));

  it("setHotel troca o hotel, reaprova, refaz o check-in e o café, e não toca nos outros itens", async () => {
    const trip = lodgingTrip();
    expect(lodgingTitles(trip, "lisboa")).toEqual(["Check-in: Hotel Baixa Sol"]);
    const res = await applyOps(trip, [{ kind: "setHotel", base: "Lisboa", area: 0, stay: 1 }], ctx());
    const lisboa = res.trip.frame!.bases[0];
    expect(lisboa.chosenStay).toBe(1);
    expect(res.trip.frame!.status).toBe("approved");
    expect(res.trip.frame!.version).toBe(trip.frame!.version + 1);
    expect(lodgingTitles(res.trip, "lisboa")).toEqual(["Check-in: Pousada do Rossio"]);
    // o novo hotel não tem café: some o café do dia seguinte à noite na base
    const breakfasts = (t: Trip) => t.days.filter((d) => d.items.some((i) => i.role === "meal")).map((d) => d.n);
    expect(breakfasts(trip)).toEqual([2, 3, 4, 5]);
    expect(breakfasts(res.trip)).toEqual([5]);
    expect(plainItems(res.trip, "lisboa")).toEqual(plainItems(trip, "lisboa"));
    expect(plainItems(res.trip, "porto")).toEqual(plainItems(trip, "porto"));
    expect(res.trip.frame!.budget.total).not.toEqual(trip.frame!.budget.total);
    expect(res.changes).toEqual([{ kind: "setHotel", label: "Hotel trocado." }]);
  });

  it("setHotel por nome e hotel inexistente → TripOpError", async () => {
    const res = await applyOps(lodgingTrip(), [{ kind: "setHotel", base: "lisboa", area: "baixa", stay: "hotel alfama mar" }], ctx());
    expect(res.trip.frame!.bases[0].chosenStay).toBe(2);
    await expect(applyOps(lodgingTrip(), [{ kind: "setHotel", base: "lisboa", area: 0, stay: 9 }], ctx())).rejects.toBeInstanceOf(TripOpError);
  });

  it("setCar muda o carro da base e deixa os dias idênticos", async () => {
    const trip = lodgingTrip();
    const res = await applyOps(trip, [{ kind: "setCar", base: "lisboa", use: true }], ctx());
    expect(res.trip.frame!.car.perBase.lisboa.use).toBe(true);
    expect(res.trip.frame!.status).toBe("approved");
    expect(res.trip.days).toEqual(trip.days);
  });

  it("setFlight cheapest aponta para a opção mais barata", async () => {
    const res = await applyOps(lodgingTrip(), [{ kind: "setFlight", option: "cheapest" }], ctx());
    const f = res.trip.frame!.flights;
    expect(f.options[f.chosen].label).toBe("cheapest");
    expect(res.trip.frame!.status).toBe("approved");
  });

  it("setStayType refaz a hospedagem de todas as bases e regenera o check-in", async () => {
    const f = routedFetch({ google: luganodante });
    const res = await applyOps(lodgingTrip(), [{ kind: "setStayType", type: "guesthouse" }], ctx(f));
    expect(res.trip.profile.lodging?.type).toBe("guesthouse");
    expect(res.trip.profile.lodging?.breakfast).toBe("nice");
    expect(res.trip.frame!.bases.map((b) => b.areas[b.chosenArea].stays[0].name)).toEqual(["Hotel Luganodante Lisboa", "Hotel Luganodante Lisboa"]);
    expect(lodgingTitles(res.trip, "porto")).toEqual(["Check-in: Hotel Luganodante Lisboa"]);
    expect(res.trip.frame!.status).toBe("approved");
  });

  it("setArea para bairro sem hotéis busca e escolhe o primeiro", async () => {
    const trip = lodgingTrip();
    trip.frame!.bases[0].areas.push({ name: "Alfama", latitude: 38.711, longitude: -9.129, why: "história", stays: [] });
    const f = routedFetch({ google: luganodante });
    const res = await applyOps(trip, [{ kind: "setArea", base: "lisboa", area: "Alfama" }], ctx(f));
    const lisboa = res.trip.frame!.bases[0];
    expect(lisboa.chosenArea).toBe(1);
    expect(lisboa.areas[1].stays[0].name).toBe("Hotel Luganodante Lisboa");
    expect(lodgingTitles(res.trip, "lisboa")).toEqual(["Check-in: Hotel Luganodante Lisboa"]);
    expect(plainItems(res.trip, "lisboa")).toEqual(plainItems(trip, "lisboa"));
  });

  it("pinHotel: o hotel achado vira o 1º, escolhido, a lista fica em 3 e o orçamento é refeito", async () => {
    const trip = lodgingTrip();
    const f = routedFetch({ google: luganodante });
    const res = await applyOps(trip, [{ kind: "pinHotel", base: "lisboa", name: "Hotel Luganodante" }], ctx(f));
    const area = res.trip.frame!.bases[0].areas[0];
    expect(area.stays.map((s) => s.name)).toEqual(["Hotel Luganodante Lisboa", "Hotel Baixa Sol", "Pousada do Rossio"]);
    expect(res.trip.frame!.bases[0].chosenStay).toBe(0);
    expect(res.trip.frame!.status).toBe("approved");
    expect(lodgingTitles(res.trip, "lisboa")).toEqual(["Check-in: Hotel Luganodante Lisboa"]);
    expect(res.trip.frame!.budget).toEqual(frameBudget(res.trip.frame!, res.trip.profile));
    expect(res.trip.frame!.budget.total).not.toEqual(trip.frame!.budget.total);
    expect(plainItems(res.trip, "lisboa")).toEqual(plainItems(trip, "lisboa"));
    // o rótulo diz o hotel de fato fixado, não o texto digitado
    expect(res.changes).toEqual([{ kind: "pinHotel", label: "Hotel escolhido: Hotel Luganodante Lisboa." }]);
    const en = await applyOps({ ...trip, lang: "en" }, [{ kind: "pinHotel", base: "lisboa", name: "luganodante" }], ctx(f));
    expect(en.changes[0].label).toBe("Hotel chosen: Hotel Luganodante Lisboa.");
  });

  it("pinHotel de um hotel que já está na lista o move para a frente, sem duplicar", async () => {
    const g = { properties: [{ name: "Hotel Alfama Mar", rate_per_night: { extracted_lowest: 880 } }] };
    const res = await applyOps(lodgingTrip(), [{ kind: "pinHotel", base: "lisboa", name: "alfama mar" }], ctx(routedFetch({ google: g })));
    expect(res.trip.frame!.bases[0].areas[0].stays.map((s) => s.name)).toEqual(["Hotel Alfama Mar", "Hotel Baixa Sol", "Pousada do Rossio"]);
  });

  it("pinHotel sem Google, com geocódigo: hotel estimado com coordenadas", async () => {
    const geo = { results: [{ id: 1, name: "Hotel Luganodante", latitude: 38.715, longitude: -9.136 }] };
    const res = await applyOps(lodgingTrip(), [{ kind: "pinHotel", base: "lisboa", name: "Hotel Luganodante" }], ctx(routedFetch({ google: {}, geocode: geo })));
    const first = res.trip.frame!.bases[0].areas[0].stays[0];
    expect(first).toMatchObject({ name: "Hotel Luganodante", source: "estimate", latitude: 38.715, longitude: -9.136 });
    expect(res.trip.frame!.bases[0].chosenStay).toBe(0);
  });

  it("pinHotel sem achar nada → TripOpError e a viagem fica intacta", async () => {
    const trip = lodgingTrip();
    const before = JSON.stringify(trip);
    await expect(applyOps(trip, [{ kind: "pinHotel", base: "lisboa", name: "Hotel Fantasma" }], ctx(routedFetch({})))).rejects.toThrow('Não achei o hotel "Hotel Fantasma" em Lisboa.');
    expect(JSON.stringify(trip)).toBe(before);
  });

  it("operação de esqueleto numa viagem sem frame → TripOpError (pt e en)", async () => {
    const ops: TripOp[] = [{ kind: "setCar", base: "lisboa", use: true }];
    const bare = { ...lodgingTrip(), frame: undefined };
    await expect(applyOps(bare, ops, ctx())).rejects.toThrow("Esta viagem não tem esqueleto para ajustar.");
    await expect(applyOps({ ...bare, lang: "en" }, ops, ctx())).rejects.toThrow("This trip has no outline to adjust.");
  });

  it("base inexistente → TripOpError com as bases; não escreve na viagem recebida", async () => {
    await expect(applyOps(lodgingTrip(), [{ kind: "setCar", base: "Roma", use: true }], ctx())).rejects.toBeInstanceOf(TripOpError);
  });

  it("os erros de esqueleto (base, bairro, estadia, voo, carro, IA) traduzem para o idioma do pedido (M-d)", async () => {
    const ptTrip = lodgingTrip();
    const enTrip: Trip = { ...lodgingTrip(), lang: "en", frame: { ...lodgingTrip().frame!, lang: "en" } };
    const noStays = (t: Trip): Trip => ({
      ...t,
      frame: { ...t.frame!, bases: t.frame!.bases.map((b, i) => (i === 1 ? { ...b, areas: b.areas.map((a) => ({ ...a, stays: [] })) } : b)) },
    });
    const noFlights = (t: Trip): Trip => ({ ...t, frame: { ...t.frame!, flights: { ...t.frame!.flights, options: [] } } });
    const noDriving = (t: Trip): Trip => ({ ...t, profile: { ...t.profile, driving: "no" } });
    const cases: [TripOp, (t: Trip) => Trip][] = [
      [{ kind: "setCar", base: "Roma", use: true }, (t) => t],
      [{ kind: "setHotel", base: "lisboa", area: "Nada", stay: 0 }, (t) => t],
      [{ kind: "setHotel", base: "lisboa", area: 0, stay: 9 }, (t) => t],
      [{ kind: "setHotel", base: "porto", area: 0, stay: "Ritz" }, noStays],
      [{ kind: "setFlight", option: 7 }, (t) => t],
      [{ kind: "setFlight", option: "cheapest" }, noFlights],
      [{ kind: "setCar", base: "lisboa", use: true }, noDriving],
      [{ kind: "refineDays", day: 1, instruction: "mais calmo" }, (t) => t],
    ];
    const { localizeError } = await import("@/lib/i18n/api");
    const fail = async (t: Trip, op: TripOp) => {
      try {
        await applyOps(t, [op], ctx());
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error(`não falhou: ${op.kind}`);
    };
    for (const [op, prep] of cases) {
      const pt = await fail(prep(ptTrip), op);
      const en = await fail(prep(enTrip), op);
      expect(pt).not.toBe(en);
      expect(localizeError(pt, "en"), pt).toBe(en);
    }
  });

  it("rótulos em inglês e LONG_OPS", async () => {
    const res = await applyOps({ ...lodgingTrip(), lang: "en" }, [{ kind: "setFlight", option: 1 }], ctx());
    expect(res.changes).toEqual([{ kind: "setFlight", label: "Flight changed." }]);
    expect([...LONG_OPS].sort()).toEqual(["addBase", "cheaper", "frameCustom", "pinHotel", "refineDays", "removeBase", "replaceBase", "setArea", "setDates", "setNights", "setStayType"]);
    expect([...MODEL_OPS].sort()).toEqual(["addBase", "cheaper", "frameCustom", "refineDays", "removeBase", "replaceBase", "setDates", "setNights"]);
  });
});

describe("applyOps: operações estruturais", () => {
  let dir: string;
  let savedKey: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "structural-ops-"));
    savedKey = process.env.SERP_API_API_KEY;
    process.env.SERP_API_API_KEY = "segredo123";
    resetServerHealth();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    generateDaysMock.mockReset();
    generateDaysMock.mockImplementation(async (o: { planned: PlannedDay[]; existing: { places: Trip["places"] } }) => ({
      days: o.planned.map((p) => ({ n: p.n, type: p.type, base: p.base, title: `novo-${p.n}`, summary: "", items: [] })),
      places: o.existing.places,
    }));
  });
  afterEach(async () => {
    if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
    else process.env.SERP_API_API_KEY = savedKey;
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });
  const ctx = (extra: Record<string, unknown> = {}) => ({
    model: {} as never,
    fetchImpl: routedFetch({ google: luganodante }) as unknown as typeof fetch,
    cacheDir: join(dir, "cache"),
    usageFile: join(dir, "usage.json"),
    ...extra,
  });
  const manual = (title: string) => ({ slot: "morning" as const, placeId: null, title, note: "feito à mão", walkMinFromPrev: null, role: "anchor" as const });

  /** Viagem pronta: cada dia do plano tem um item manual "<base>-<n>"; o esqueleto está aprovado. */
  const readyTrip = (): Trip => {
    const t = lodgingTrip();
    const days = dayPlan(t.frame!).map((p) => ({ n: p.n, type: p.type, base: p.base, title: `${p.base}-${p.n}`, summary: "", items: [manual(`${p.base}-${p.n}`)] }));
    return reconcileLodging({
      ...t,
      days,
      profile: { ...t.profile, destination: { name: "Portugal", latitude: 39.5, longitude: -8, kind: "country" } },
    });
  };
  const manualTitles = (t: Trip) => t.days.map((d) => d.items.find((i) => i.note === "feito à mão")?.title ?? `gerado-${d.n}`);
  const asked = () => (generateDaysMock.mock.calls[0][0].planned as PlannedDay[]).map((p) => [p.n, p.base, p.type]);
  const sintra = {
    name: "Sintra",
    latitude: 38.8,
    longitude: -9.38,
    why: "palácios",
    anchors: ["Pena", "Quinta da Regaleira"],
    dayTrips: [],
    areas: [{ name: "Centro histórico", latitude: 38.8, longitude: -9.38, why: "central" }],
    car: { use: false, why: "trem" },
    legIn: { mode: "train", why: "trem", costPerPerson: { low: 10, high: 15 } },
    legOut: { mode: "train", why: "trem", costPerPerson: { low: 10, high: 15 } },
  };

  it("setNights: noites novas, esqueleto aprovado, só o dia que falta é gerado e a versão sobe via runOps", async () => {
    const trip = readyTrip();
    const store = createTripStore(await mkdtemp(join(dir, "store-")));
    await store.save(trip);
    const { trip: out } = await runOps({ store, tripId: trip.id, baseVersion: 0, ops: [{ kind: "setNights", base: "lisboa", nights: 2 }], source: "ui", ctx: ctx() });
    expect(out.frame?.bases.map((b) => b.nights)).toEqual([2, 3]);
    expect(out.frame?.status).toBe("approved");
    expect(out.version).toBe(1);
    expect(asked()).toEqual([[5, "porto", "normal"]]);
    expect(manualTitles(out)).toEqual(["lisboa-1", "lisboa-2", "porto-4", "porto-5", "gerado-5", "porto-6"]);
    expect(await store.versionCount(trip.id)).toBe(1);
  });

  it("removeBase da única base → TripOpError com a mensagem de única base", async () => {
    const t = readyTrip();
    const single = { ...t, frame: { ...t.frame!, bases: [{ ...t.frame!.bases[0], nights: 5 }] } };
    await expect(applyOps(single, [{ kind: "removeBase", base: "lisboa" }], ctx())).rejects.toThrow(/única base/);
    await expect(applyOps({ ...single, lang: "en", frame: { ...single.frame, lang: "en" } }, [{ kind: "removeBase", base: "lisboa" }], ctx())).rejects.toThrow(/only base/);
    expect(generateDaysMock).not.toHaveBeenCalled();
  });

  it("addBase: base nova, só os dias dela (e a chegada na vizinha, que agora vem dela) são gerados; os outros ficam idênticos", async () => {
    const trip = readyTrip();
    const model = modelReturning(sintra);
    const out = (await applyOps(trip, [{ kind: "addBase", name: "Sintra", nights: 1, after: "lisboa" }], ctx({ model }))).trip;
    expect(out.frame?.bases.map((b) => b.id)).toEqual(["lisboa", "sintra", "porto"]);
    expect(out.frame?.status).toBe("approved");
    // o dia de chegada no Porto contava o trecho Lisboa → Porto, que não existe mais: é gerado de novo (I2)
    expect(asked()).toEqual([[4, "sintra", "travel"], [5, "porto", "travel"]]);
    // Porto cede a noite a Sintra (perde o dia normal, o do fim da estadia); a volta, que vem do próprio Porto, fica
    expect(out.days.map((d) => d.title)).toEqual(["lisboa-1", "lisboa-2", "lisboa-3", "novo-4", "novo-5", "porto-6"]);
    expect(out.days[5].items.filter((i) => i.role !== "lodging" && i.role !== "meal")).toEqual(trip.days[5].items.filter((i) => i.role !== "lodging" && i.role !== "meal"));
    // os dias de Lisboa (itens manuais inclusive) são os mesmos de antes
    expect(out.days.filter((d) => d.base === "lisboa").map((d) => d.items.filter((i) => i.role !== "lodging" && i.role !== "meal"))).toEqual(
      trip.days.filter((d) => d.base === "lisboa").map((d) => d.items.filter((i) => i.role !== "lodging" && i.role !== "meal")),
    );
    expect(out.days.filter((d) => d.base === "lisboa").map((d) => d.title)).toEqual(["lisboa-1", "lisboa-2", "lisboa-3"]);
    expect(out.days.find((d) => d.base === "sintra")?.title).toBe("novo-4");
  });

  it("replaceBase troca a base e gera só os dias dela", async () => {
    const trip = readyTrip();
    const out = (await applyOps(trip, [{ kind: "replaceBase", base: "porto", name: "Sintra" }], ctx({ model: modelReturning(sintra) }))).trip;
    expect(out.frame?.bases.map((b) => b.id)).toEqual(["lisboa", "sintra"]);
    expect(out.days.filter((d) => d.base === "lisboa").map((d) => d.title)).toEqual(["lisboa-1", "lisboa-2", "lisboa-3"]);
    expect([...new Set((generateDaysMock.mock.calls[0][0].planned as PlannedDay[]).map((p) => p.base))]).toEqual(["sintra"]);
  });

  it("addBase de uma cidade que já é base → TripOpError e nada muda", async () => {
    const trip = readyTrip();
    const snapshot = structuredClone(trip);
    await expect(applyOps(trip, [{ kind: "addBase", name: "Porto", nights: 1, after: "lisboa" }], ctx({ model: modelReturning(sintra) }))).rejects.toThrow(TripOpError);
    expect(trip).toEqual(snapshot);
  });

  it("setDates para 20 dias: viagem com 14 dias, nota de teto no esqueleto e nenhum dia além do 14º", async () => {
    const out = (await applyOps(readyTrip(), [{ kind: "setDates", start: "2027-03-01", end: "2027-03-20" }], ctx())).trip;
    expect(out.days).toHaveLength(14);
    expect(out.frame?.dates).toEqual({ start: "2027-03-01", end: "2027-03-14", example: false });
    expect(out.frame?.notes.some((n) => n.includes("20 dias"))).toBe(true);
    expect(out.frame?.status).toBe("approved");
    expect(Math.max(...(generateDaysMock.mock.calls[0][0].planned as PlannedDay[]).map((p) => p.n))).toBeLessThanOrEqual(14);
  });

  it("setDates inválido (passado) → TripOpError", async () => {
    await expect(applyOps(readyTrip(), [{ kind: "setDates", start: "2020-01-01", end: "2020-01-05" }], ctx())).rejects.toBeInstanceOf(TripOpError);
  });

  it("a geração dos dias falha: runOps rejeita; versão e histórico ficam iguais", async () => {
    const trip = readyTrip();
    const store = createTripStore(await mkdtemp(join(dir, "store-")));
    await store.save(trip);
    generateDaysMock.mockRejectedValue(new Error("IA caiu"));
    await expect(runOps({ store, tripId: trip.id, baseVersion: 0, ops: [{ kind: "setNights", base: "lisboa", nights: 2 }], source: "ui", ctx: ctx() })).rejects.toThrow("IA caiu");
    expect(await store.get(trip.id)).toEqual(trip);
    expect(await store.versionCount(trip.id)).toBe(0);
  });

  it("viagem sem esqueleto + setNights → TripOpError (pt e en)", async () => {
    const bare = { ...readyTrip(), frame: undefined };
    await expect(applyOps(bare, [{ kind: "setNights", base: "lisboa", nights: 2 }], ctx())).rejects.toThrow("Esta viagem não tem esqueleto para ajustar.");
    await expect(applyOps({ ...bare, lang: "en" }, [{ kind: "setNights", base: "lisboa", nights: 2 }], ctx())).rejects.toThrow("This trip has no outline to adjust.");
  });

  it("os erros estruturais (noites, única base, datas, base repetida, prazo) traduzem para o idioma do pedido", async () => {
    const { localizeError } = await import("@/lib/i18n/api");
    const { ADJ } = await import("@/lib/frame/adjust.text");
    const { SINGLE_BASE_TEXT: S } = await import("@/lib/frame/single-base.text");
    const ptTrip = readyTrip();
    const enTrip: Trip = { ...readyTrip(), lang: "en", frame: { ...readyTrip().frame!, lang: "en" } };
    const single = (t: Trip): Trip => ({ ...t, frame: { ...t.frame!, bases: [{ ...t.frame!.bases[0], nights: 5 }] } });
    const same = (t: Trip) => t;
    const cases: [TripOp, (t: Trip) => Trip][] = [
      [{ kind: "setNights", base: "lisboa", nights: 9 }, same],
      [{ kind: "setNights", base: "lisboa", nights: 2 }, single],
      [{ kind: "removeBase", base: "lisboa" }, single],
      [{ kind: "setDates", start: "2027-02-30", end: "2027-03-02" }, same],
      [{ kind: "setDates", start: "2027-03-05", end: "2027-03-02" }, same],
      [{ kind: "setDates", start: "2020-01-01", end: "2020-01-05" }, same],
      [{ kind: "addBase", name: "Porto", nights: 1, after: "lisboa" }, same],
    ];
    const fail = async (t: Trip, op: TripOp) => {
      try {
        await applyOps(t, [op], ctx({ model: modelReturning(sintra) }));
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error(`não falhou: ${op.kind}`);
    };
    for (const [op, prep] of cases) {
      const pt = await fail(prep(ptTrip), op);
      const en = await fail(prep(enTrip), op);
      expect(pt).not.toBe(en);
      expect(localizeError(pt, "en"), pt).toBe(en);
    }
    // os que o motor não alcança num caso simples: o texto de cada idioma, direto da fonte
    const pairs: [string, string][] = [
      [S.pt.plannerTimeout, S.en.plannerTimeout],
      [S.pt.badPosition(5, 3), S.en.badPosition(5, 3)],
      [S.pt.alreadyBase("Como"), S.en.alreadyBase("Como")],
      [ADJ.pt.baseExists("Como", "Lisboa, Porto"), ADJ.en.baseExists("Como", "Lisboa, Porto")],
      [ADJ.pt.onlyBaseNights("Lisboa", "5 noites"), ADJ.en.onlyBaseNights("Lisboa", "5 nights")],
      [ADJ.pt.maxNights("Lisboa", "1 noite", 6), ADJ.en.maxNights("Lisboa", "1 night", 6)],
    ];
    expect(localizeError(S.pt.tooMany(3), "en")).toBe(S.en.tooMany(3));
    expect(localizeError(S.pt.tooMany(1), "en")).toBe(S.en.tooMany(1));
    for (const [pt, en] of pairs) expect(localizeError(pt, "en"), pt).toBe(en);
  });

  it("rótulos usam o nome da base, não o id digitado (setNights, removeBase, replaceBase)", async () => {
    const t = readyTrip();
    const frame = { ...t.frame!, bases: t.frame!.bases.map((b) => (b.id === "porto" ? { ...b, id: "porto-2" } : b)) };
    const days = t.days.map((d) => (d.base === "porto" ? { ...d, base: "porto-2" } : d));
    const trip = { ...t, frame, days };
    const nights = await applyOps(trip, [{ kind: "setNights", base: "porto-2", nights: 3 }], ctx());
    expect(nights.changes[0].label).toBe("Porto: 3 noites (Lisboa: 2).");
    const removed = await applyOps(trip, [{ kind: "removeBase", base: "porto-2" }], ctx());
    expect(removed.changes[0].label).toBe("Base Porto removida.");
    expect(removed.trip.frame?.status).toBe("approved");
    const replaced = await applyOps(trip, [{ kind: "replaceBase", base: "porto-2", name: "Sintra" }], ctx({ model: modelReturning(sintra) }));
    expect(replaced.changes[0].label).toBe("Base Porto trocada por Sintra.");
    expect(replaced.trip.frame?.status).toBe("approved");
  });

  /** A resposta da planejadora que devolve o esqueleto como está (o ajuste só o reaprova). */
  const samePlan = (trip: Trip) => {
    const same = JSON.parse(JSON.stringify(trip.frame)) as NonNullable<Trip["frame"]>;
    return {
      bases: same.bases.map((b) => ({ name: b.name, latitude: b.latitude, longitude: b.longitude, nights: b.nights, why: b.why, anchors: b.anchors, dayTrips: b.dayTrips, areas: b.areas.map((a) => ({ name: a.name, latitude: a.latitude, longitude: a.longitude, why: a.why })) })),
      legs: same.legs.map((l) => ({ from: l.from, to: l.to, mode: l.mode, why: l.why ?? "x", costPerPerson: l.costPerPerson ?? { low: 0, high: 0 } })),
      car: same.bases.map((b) => ({ base: b.name, use: false, why: "a pé" })),
      iata: same.iata,
      estimates: { flightPerPerson: { low: 5000, high: 6000 }, ...same.estimates },
    };
  };
  const checkIn = (t: Trip, n: number) => t.days.find((d) => d.n === n)?.items.find((i) => i.role === "lodging")?.title;
  const hasBreakfast = (t: Trip, n: number) => !!t.days.find((d) => d.n === n)?.items.some((i) => i.role === "meal" && isBreakfastTitle(i.title));

  it("cheaper e frameCustom devolvem o esqueleto aprovado", async () => {
    const trip = readyTrip();
    const plan = samePlan(trip);
    for (const op of [{ kind: "cheaper" }, { kind: "frameCustom", instruction: "mais calmo" }] as TripOp[]) {
      const out = await applyOps(trip, [op], ctx({ model: modelReturning(plan) }));
      expect(out.trip.frame?.status).toBe("approved");
    }
  });

  it("cheaper troca o hotel escolhido: o check-in nomeia o hotel novo e o café some com ele, sem dia gerado (C1)", async () => {
    const trip = readyTrip();
    expect(checkIn(trip, 1)).toContain("Hotel Baixa Sol");
    expect([2, 3, 4].map((n) => hasBreakfast(trip, n))).toEqual([true, true, true]);
    const out = (await applyOps(trip, [{ kind: "cheaper" }], ctx({ model: modelReturning(samePlan(trip)) }))).trip;
    expect(out.frame?.bases[0].chosenStay).toBe(1);
    expect(generateDaysMock).not.toHaveBeenCalled();
    expect(checkIn(out, 1)).toContain("Pousada do Rossio");
    // a Pousada do Rossio não tem café: as manhãs depois das noites em Lisboa (dias 2, 3 e a chegada no Porto) ficam sem
    expect([2, 3, 4].map((n) => hasBreakfast(out, n))).toEqual([false, false, false]);
    expect(manualTitles(out)).toEqual(manualTitles(trip));
  });

  it("cheaper: o rótulo só diz que ficou mais barato quando o preço baixou (P52)", async () => {
    const label = async (trip: Trip) => (await applyOps(trip, [{ kind: "cheaper" }], ctx({ model: modelReturning(samePlan(trip)) }))).changes[0].label;
    const trip = readyTrip();
    expect(await label(trip)).toBe("Roteiro mais barato.");
    expect(await label({ ...trip, lang: "en" })).toBe("Cheaper itinerary.");

    // já está no hotel e no voo mais baratos: nada muda
    const cheapest = structuredClone(trip);
    cheapest.frame!.bases[0].chosenStay = 1;
    cheapest.frame!.flights.chosen = 1;
    expect(await label(cheapest)).toBe("Pedido para deixar mais barato: o preço não baixou.");
    expect(await label({ ...cheapest, lang: "en" })).toBe("Request to make it cheaper: the price didn't go down.");

    // o hotel de antes não tinha preço: o de agora tem, mas não há com o que comparar
    const noPrice = structuredClone(trip);
    delete noPrice.frame!.bases[0].areas[0].stays[0].nightly;
    expect(await label(noPrice)).toBe("Pedido para deixar mais barato: não deu para confirmar se o preço baixou.");
    expect(await label({ ...noPrice, lang: "en" })).toBe("Request to make it cheaper: couldn't confirm whether the price went down.");
  });

  it("setDates refaz a busca e a estadia escolhida: o check-in de cada base nomeia o hotel achado (C1)", async () => {
    const trip = readyTrip();
    expect(checkIn(trip, 1)).toContain("Hotel Baixa Sol");
    expect(checkIn(trip, 4)).toContain("Pousada da Ribeira");
    const out = (await applyOps(trip, [{ kind: "setDates", start: "2027-03-01", end: "2027-03-06" }], ctx())).trip;
    expect(out.frame?.bases.map((b) => b.nights)).toEqual([3, 2]);
    expect(generateDaysMock).not.toHaveBeenCalled();
    expect(checkIn(out, 1)).toContain("Hotel Luganodante Lisboa");
    expect(checkIn(out, 4)).toContain("Hotel Luganodante Lisboa");
    expect(manualTitles(out)).toEqual(manualTitles(trip));
  });

  it("addBase sem modelo → TripOpError; entradas fora do limite rejeitadas pelo esquema", async () => {
    await expect(applyOps(readyTrip(), [{ kind: "addBase", name: "Sintra", nights: 1, after: "lisboa" }], { ...ctx(), model: undefined })).rejects.toBeInstanceOf(TripOpError);
    expect(TripOpSchema.safeParse({ kind: "setNights", base: "x", nights: 14 }).success).toBe(false);
    expect(TripOpSchema.safeParse({ kind: "setDates", start: "01/03/2027", end: "2027-03-02" }).success).toBe(false);
    expect(TripOpSchema.safeParse({ kind: "frameCustom", instruction: "ab" }).success).toBe(false);
    expect(TripOpSchema.safeParse({ kind: "cheaper" }).success).toBe(true);
  });

  it("rótulos pt e en; a viagem recebida (congelada) não é alterada", async () => {
    const trip = readyTrip();
    const deepFreeze = <T,>(o: T): T => {
      if (o && typeof o === "object" && !Object.isFrozen(o)) {
        Object.freeze(o);
        for (const v of Object.values(o)) deepFreeze(v);
      }
      return o;
    };
    const pt = await applyOps(deepFreeze(structuredClone(trip)), [{ kind: "setNights", base: "lisboa", nights: 2 }], ctx());
    expect(pt.changes).toEqual([{ kind: "setNights", label: "Lisboa: 2 noites (Porto: 3)." }]);
    const en = await applyOps({ ...trip, lang: "en" }, [{ kind: "setNights", base: "lisboa", nights: 2 }], ctx());
    expect(en.changes[0].label).toBe("Lisboa: 2 nights (Porto: 3).");
  });
});

describe("operações internas da conversa", () => {
  const ctx = () => ({});
  const draft = (): Trip => ({
    ...baseTrip(),
    days: [],
    places: [],
    stage: "frame",
    frame: exampleFrame(),
  });
  const interview = (): Trip => ({ ...draft(), frame: undefined, stage: "interview" });
  const setDaysOp = (): Extract<TripOp, { kind: "setDays" }> => ({
    kind: "setDays",
    days: baseTrip().days,
    places: baseTrip().places,
    overview: { why: "Novo", neighborhoods: [], checklist: [] },
    climate: null,
    title: "Lisboa clássica",
  });

  it("setProfile mescla o perfil; sem mudança nas entradas do esqueleto, ele fica", async () => {
    const out = await applyOps(draft(), [{ kind: "setProfile", patch: { interests: ["museus"] } }], ctx());
    expect(out.trip.profile.interests).toContain("museus");
    expect(out.trip.frame).toBeDefined();
    expect(out.trip.stage).toBe("frame");
    expect(out.changes[0].label).toBe("Perfil atualizado.");
  });

  it("setProfile com destino novo e esqueleto em frame: descarta o esqueleto e volta a interview", async () => {
    const out = await applyOps(
      draft(),
      [{ kind: "setProfile", patch: { destination: { name: "Roma", latitude: 41.9, longitude: 12.5 } } }],
      ctx(),
    );
    expect(out.trip.frame).toBeUndefined();
    expect(out.trip.stage).toBe("interview");
  });

  it("setProfile em ready mescla e mantém o esqueleto", async () => {
    const out = await applyOps(
      baseTrip(),
      [{ kind: "setProfile", patch: { destination: { name: "Roma", latitude: 41.9, longitude: 12.5 } } }],
      ctx(),
    );
    expect(out.trip.frame).toBeDefined();
    expect(out.trip.profile.destination?.name).toBe("Roma");
  });

  it("setOutline grava o esqueleto e põe frame; em ready → TripOpError (pt e en)", async () => {
    const out = await applyOps(interview(), [{ kind: "setOutline", frame: exampleFrame() }], ctx());
    expect(out.trip.stage).toBe("frame");
    expect(out.trip.frame?.status).toBe("draft");
    await expect(applyOps(baseTrip(), [{ kind: "setOutline", frame: exampleFrame() }], ctx())).rejects.toBeInstanceOf(TripOpError);
    await expect(applyOps({ ...baseTrip(), lang: "en" }, [{ kind: "setOutline", frame: exampleFrame() }], ctx())).rejects.toThrow(/already has an itinerary/);
  });

  it("setDays sem esqueleto aprovado → TripOpError; com ele, grava e põe ready", async () => {
    await expect(applyOps(draft(), [setDaysOp()], ctx())).rejects.toBeInstanceOf(TripOpError);
    await expect(applyOps(interview(), [setDaysOp()], ctx())).rejects.toBeInstanceOf(TripOpError);
    const approved = { ...draft(), frame: { ...exampleFrame(), status: "approved" as const } };
    const out = await applyOps(approved, [setDaysOp()], ctx());
    expect(out.trip.stage).toBe("ready");
    expect(out.trip.days).toHaveLength(2);
    expect(out.trip.title).toBe("Lisboa clássica");
    expect(out.changes[0].label).toBe("Roteiro montado.");
  });

  it("payload malformado nas três operações internas → TripOpError (pt e en)", async () => {
    const approved = { ...draft(), frame: { ...exampleFrame(), status: "approved" as const } };
    const badDays = { ...setDaysOp(), days: [{ n: "um" }] } as unknown as TripOp;
    await expect(applyOps(approved, [badDays], ctx())).rejects.toThrow("O roteiro gerado veio inválido; tente de novo.");
    await expect(applyOps({ ...approved, lang: "en" }, [badDays], ctx())).rejects.toThrow("The generated itinerary was invalid; try again.");
    await expect(applyOps(interview(), [{ kind: "setOutline", frame: { version: 1 } } as unknown as TripOp], ctx())).rejects.toBeInstanceOf(TripOpError);
    await expect(applyOps(draft(), [{ kind: "setProfile", patch: { party: { size: "muitos" } } } as unknown as TripOp], ctx())).rejects.toBeInstanceOf(TripOpError);
  });
});
