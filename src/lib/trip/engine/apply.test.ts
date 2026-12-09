import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { Place } from "@/lib/tools/places";
import { reconcileLodging } from "../lodging";
import type { Trip } from "../schema";
import { applyOps } from "./apply";
import { TripOpError, TripOpSchema, type TripOp } from "./ops";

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
