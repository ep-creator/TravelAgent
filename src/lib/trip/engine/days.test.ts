import { beforeEach, describe, expect, it, vi } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { TripFrame } from "@/lib/frame/schema";
import { reconcileLodging } from "../lodging";
import { dayPlan, type PlannedDay } from "../days";
import type { Day, Item, Trip } from "../schema";
import { lodgingTrip } from "./__fixtures__/trip";
import { partitionDays, reconcileDays } from "./days";
import { TripOpError } from "./ops";

const generateDaysMock = vi.hoisted(() => vi.fn());
vi.mock("../build", async (orig) => ({ ...(await orig<typeof import("../build")>()), generateDays: generateDaysMock }));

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

describe("partitionDays", () => {
  it("casa na ordem por base e tipo, renumera e devolve o resto", () => {
    const old = tripOf(frameOf(["a", 3], ["b", 2])).days;
    const next = dayPlan(frameOf(["a", 2], ["b", 3]));
    const { kept, toGenerate } = partitionDays(old, next);
    expect([...kept].map(([n, d]) => [n, d.title])).toEqual([[1, "a-1"], [2, "a-2"], [3, "b-4"], [4, "b-5"], [6, "b-6"]]);
    expect(kept.get(3)?.n).toBe(3);
    expect(toGenerate.map((p) => p.n)).toEqual([5]);
  });
});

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

  it("remover a base B: os dias dela somem e só a herdeira ganha dias gerados", async () => {
    const trip = tripOf(frameOf(["a", 2], ["b", 2], ["c", 1]));
    const out = await reconcileDays(trip, frameOf(["a", 4], ["c", 1]), ctx);
    expect(asked()).toEqual([[3, "a", "normal"], [4, "a", "normal"]]);
    expect(out.days.some((d) => d.base === "b")).toBe(false);
    expect(titles(out)).toEqual(["a-1", "a-2", "gerado-3", "gerado-4", "c-5", "c-6"]);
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
