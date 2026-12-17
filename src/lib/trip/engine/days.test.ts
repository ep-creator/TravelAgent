import { beforeEach, describe, expect, it, vi } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { TripFrame } from "@/lib/frame/schema";
import { reconcileLodging } from "../lodging";
import { dayPlan, type PlannedDay } from "../days";
import type { Day, Item, Trip } from "../schema";
import { lodgingTrip } from "./__fixtures__/trip";
import { reconcileDays } from "./days";
import { TripOpError } from "./ops";

const generateDaysMock = vi.hoisted(() => vi.fn());
vi.mock("../build/build", async (orig) => ({ ...(await orig<typeof import("../build/build")>()), generateDays: generateDaysMock }));

const manual = (title: string): Item => ({ slot: "morning", placeId: null, title, note: "feito à mão", walkMinFromPrev: null, role: "anchor" });

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Frame com as bases dadas (id, noites), reaproveitando as bases do exemplo. */
function frameOf(...bases: [string, number][]): TripFrame {
  const f = exampleFrame();
  const proto = f.bases[0];
  f.bases = bases.map(([id, nights]) => ({ ...proto, id, name: id, nights }));
  return f;
}

/** Viagem em que cada dia do plano tem um item manual com título único "<base>-<n>". */
function tripOf(frame: TripFrame): Trip {
  const base = lodgingTrip();
  const days: Day[] = dayPlan(frame).map((p) => ({ n: p.n, type: p.type, base: p.base, title: `${p.base}-${p.n}`, summary: "", items: [manual(`${p.base}-${p.n}`)] }));
  return { ...base, frame, days, places: [] };
}

const titles = (t: Trip) => t.days.map((d) => d.items.find((i) => i.note === "feito à mão")?.title ?? `gerado-${d.n}`);
const asked = () => (generateDaysMock.mock.calls[0][0].planned as PlannedDay[]).map((p) => [p.n, p.base, p.type]);

beforeEach(() => {
  generateDaysMock.mockReset();
  generateDaysMock.mockImplementation(async (o: { planned: PlannedDay[]; existing: { places: Trip["places"] } }) => ({
    days: o.planned.map((p) => ({ n: p.n, type: p.type, base: p.base, title: `novo-${p.n}`, summary: "", items: [] })),
    places: o.existing.places,
  }));
});

const ctx = { model: {} as never };

describe("reconcileDays", () => {
  it("base A 3→2 noites: os dois primeiros dias ficam idênticos e só o fim da última base é gerado", async () => {
    const trip = tripOf(frameOf(["a", 3], ["b", 2]));
    const out = await reconcileDays(trip, frameOf(["a", 2], ["b", 3]), ctx);
    expect(asked()).toEqual([[5, "b", "normal"]]);
    expect(titles(out)).toEqual(["a-1", "a-2", "b-4", "b-5", "gerado-5", "b-6"]);
    expect(out.days.map((d) => d.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(out.days[0].items.filter((i) => i.role !== "lodging")).toEqual(trip.days[0].items);
    expect(out.frame?.bases.map((b) => b.nights)).toEqual([2, 3]);
  });

  it("base A 2→3 noites: gera 1 dia no fim de A, a última base perde o último dia normal e a volta fica", async () => {
    const trip = tripOf(frameOf(["a", 2], ["b", 3]));
    const out = await reconcileDays(trip, frameOf(["a", 3], ["b", 2]), ctx);
    expect(asked()).toEqual([[3, "a", "normal"]]);
    expect(titles(out)).toEqual(["a-1", "a-2", "gerado-3", "b-3", "b-4", "b-6"]);
    expect(out.days.map((d) => d.n)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("remover a base B (do meio): os dias dela somem, a herdeira ganha dias e a chegada em C (agora vinda de A) é gerada de novo (I2)", async () => {
    const trip = tripOf(frameOf(["a", 2], ["b", 2], ["c", 1]));
    const out = await reconcileDays(trip, frameOf(["a", 4], ["c", 1]), ctx);
    expect(asked()).toEqual([[3, "a", "normal"], [4, "a", "normal"], [5, "c", "travel"]]);
    expect(out.days.some((d) => d.base === "b")).toBe(false);
    expect(titles(out)).toEqual(["a-1", "a-2", "gerado-3", "gerado-4", "gerado-5", "c-6"]);
  });

  it("remover a 1ª base: o dia 1 (que contava a chegada em B vinda de A) é gerado de novo; os dias normais de B ficam (I2)", async () => {
    const trip = tripOf(frameOf(["a", 2], ["b", 3]));
    const out = await reconcileDays(trip, frameOf(["b", 5]), ctx);
    expect(asked()).toEqual([[1, "b", "travel"], [4, "b", "normal"], [5, "b", "normal"]]);
    expect(titles(out)).toEqual(["gerado-1", "b-4", "b-5", "gerado-4", "gerado-5", "b-6"]);
    expect(out.days[1]).toEqual({ ...trip.days[3], n: 2 });
    expect(out.days[2]).toEqual({ ...trip.days[4], n: 3 });
  });

  it("menos 1 noite em A (vai para C): a chegada em B, deslocada, não ganha de volta o check-in tirado à mão (I3)", async () => {
    const trip0 = reconcileLodging(tripOf(frameOf(["a", 3], ["b", 2], ["c", 1])));
    const arrivalB = trip0.days[3];
    expect(arrivalB.items.some((i) => i.role === "lodging")).toBe(true);
    const trip: Trip = deepFreeze({ ...trip0, days: trip0.days.map((d) => (d.n === 4 ? { ...d, items: d.items.filter((i) => i.role !== "lodging") } : d)) });
    const out = await reconcileDays(trip, frameOf(["a", 2], ["b", 2], ["c", 2]), ctx);
    expect(out.days[2].base).toBe("b");
    expect(out.days[2].items.some((i) => i.role === "lodging")).toBe(false);
    expect(out.days[2]).toEqual({ ...trip.days[3], n: 3 });
  });

  it("hotel da base mudou no esqueleto novo: o check-in nomeia o hotel novo e o café segue o café dele, até o dia seguinte à última noite (C1)", async () => {
    const frame = frameOf(["a", 2], ["b", 2]);
    const withStays = (f: TripFrame, chosen: number): TripFrame => ({
      ...f,
      bases: f.bases.map((b) =>
        b.id === "a"
          ? {
              ...b,
              chosenArea: 0,
              chosenStay: chosen,
              areas: [{ ...b.areas[0], stays: [{ name: "Hotel Velho", amenities: [], breakfast: true, source: "google" as const }, { name: "Hotel Novo", amenities: [], breakfast: false, source: "google" as const }] }],
            }
          : b,
      ),
    });
    const trip = deepFreeze(reconcileLodging(tripOf(withStays(frame, 0))));
    const isBreakfast = (i: Item) => i.role === "meal" && /caf|break/i.test(i.title);
    expect(trip.days[0].items.find((i) => i.role === "lodging")?.title).toContain("Hotel Velho");
    expect(trip.days[1].items.some(isBreakfast)).toBe(true);
    expect(trip.days[2].items.some(isBreakfast)).toBe(true);
    const out = await reconcileDays(trip, withStays(frame, 1), {});
    expect(generateDaysMock).not.toHaveBeenCalled();
    expect(out.days[0].items.find((i) => i.role === "lodging")?.title).toContain("Hotel Novo");
    expect(out.days[1].items.some(isBreakfast)).toBe(false);
    expect(out.days[2].items.some(isBreakfast)).toBe(false);
    // a base B (hotel igual) não é tocada
    expect(out.days.slice(3)).toEqual(trip.days.slice(3));
  });

  it("mês de início novo: busca o clima do mês novo, passa à geração e guarda na viagem; falha mantém o antigo (M7)", async () => {
    const trip = deepFreeze({ ...tripOf(frameOf(["a", 3], ["b", 2])), climate: null });
    const next = { ...frameOf(["a", 2], ["b", 3]), dates: { start: "2027-07-01", end: "2027-07-06", example: false } };
    const days = Array.from({ length: 31 * 3 }, (_, i) => i);
    const archive = {
      daily: {
        time: days.map((i) => `${2024 + Math.floor(i / 31)}-07-${String((i % 31) + 1).padStart(2, "0")}`),
        temperature_2m_max: days.map(() => 30),
        temperature_2m_min: days.map(() => 20),
        precipitation_sum: days.map(() => 0),
      },
    };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(archive))) as unknown as typeof fetch;
    const out = await reconcileDays(trip, next, { ...ctx, fetchImpl });
    expect(String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain("archive-api.open-meteo.com");
    expect(out.climate).toMatchObject({ ok: true, month: 7, avgHighC: 30, avgLowC: 20 });
    expect(generateDaysMock.mock.calls[0][0].climate).toEqual(out.climate);

    const failing = vi.fn(async () => new Response("erro", { status: 500 })) as unknown as typeof fetch;
    const kept = await reconcileDays(out, { ...next, dates: { start: "2027-09-01", end: "2027-09-06", example: false } }, { ...ctx, fetchImpl: failing });
    expect(kept.climate).toEqual(out.climate);

    // mesmo mês: sem busca
    const same = vi.fn() as unknown as typeof fetch;
    await reconcileDays(out, { ...next, bases: next.bases }, { ...ctx, fetchImpl: same });
    expect(same).not.toHaveBeenCalled();
  });

  it("cancelar durante a busca do clima interrompe o pedido e mantém o clima antigo", async () => {
    const trip = tripOf(frameOf(["a", 3], ["b", 2]));
    const next = { ...trip.frame!, dates: { start: "2027-07-01", end: "2027-07-06", example: false } };
    const ac = new AbortController();
    let seen: AbortSignal | null | undefined;
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      seen = init?.signal;
      ac.abort();
      throw ac.signal.reason;
    }) as unknown as typeof fetch;
    const out = await reconcileDays(trip, next, { ...ctx, fetchImpl, signal: ac.signal });
    expect(seen?.aborted).toBe(true);
    expect(out.climate).toEqual(trip.climate);
  });

  it("base intacta com check-in e café tirados à mão não é tocada; dias gerados e bases deslocadas ganham o deles", async () => {
    const trip0 = reconcileLodging(tripOf(frameOf(["a", 3], ["b", 2], ["c", 1])));
    const isGen = (i: Item) => i.role === "lodging" || (i.role === "meal" && /caf|break/i.test(i.title));
    expect(trip0.days[0].items.some((i) => i.role === "lodging")).toBe(true);
    expect(trip0.days[2].items.some(isGen)).toBe(true);
    const trip: Trip = {
      ...trip0,
      days: trip0.days.map((d) => (d.n === 1 || d.n === 3 ? { ...d, items: d.items.filter((i) => !isGen(i)) } : d)),
    };
    const out = await reconcileDays(trip, frameOf(["a", 3], ["b", 1], ["c", 2]), ctx);
    expect(out.days.slice(0, 3)).toEqual(trip.days.slice(0, 3));
    expect(out.days[0].items.some((i) => i.role === "lodging")).toBe(false);
    expect(out.days[4].items.some((i) => i.role === "lodging")).toBe(true);
    expect(out.days[5].items.some((i) => i.role === "meal")).toBe(true);
  });

  it("nada mudou no plano: dias idênticos e modelo não chamado", async () => {
    const trip = tripOf(frameOf(["a", 3], ["b", 2]));
    const out = await reconcileDays(trip, trip.frame!, {});
    expect(generateDaysMock).not.toHaveBeenCalled();
    expect(titles(out)).toEqual(titles(trip));
    expect(out.days.map((d) => d.n)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("sem modelo e com dia a gerar: TripOpError", async () => {
    const trip = tripOf(frameOf(["a", 3], ["b", 2]));
    await expect(reconcileDays(trip, frameOf(["a", 2], ["b", 3]), {})).rejects.toBeInstanceOf(TripOpError);
    expect(generateDaysMock).not.toHaveBeenCalled();
  });

  it("não muta a entrada e repassa o progresso como { op, message }", async () => {
    const trip = deepFreeze(tripOf(frameOf(["a", 3], ["b", 2])));
    const next = deepFreeze(frameOf(["a", 2], ["b", 3]));
    generateDaysMock.mockImplementationOnce(async (o: { planned: PlannedDay[]; onProgress: (e: unknown) => void }) => {
      o.onProgress({ step: "plan", status: "running" });
      return { days: o.planned.map((p) => ({ n: p.n, type: p.type, base: p.base, title: "x", summary: "", items: [] })), places: [] };
    });
    const onProgress = vi.fn();
    await reconcileDays(trip, next, { ...ctx, onProgress }, 3);
    expect(onProgress).toHaveBeenCalledWith({ op: 3, message: expect.any(String) });
    const o = generateDaysMock.mock.calls[0][0];
    expect(o.frame).toBe(next);
    expect(o.existing.days.map((d: Day) => d.n)).toEqual([1, 2, 3, 4, 6]);
  });
});
