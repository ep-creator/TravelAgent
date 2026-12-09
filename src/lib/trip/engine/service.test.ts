import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Place } from "@/lib/tools/places";
import type { Trip } from "../schema";
import { createTripStore } from "../store";
import { NoHistoryError, TripConflictError, rememberPlaces, runOps, undoTrip, updateTripMeta } from "./service";
import { TripOpError, type TripOp } from "./ops";

const ID = "abcdefghij";

const baseTrip = (over: Partial<Trip> = {}): Trip => ({
  id: ID,
  createdAt: "2026-10-05T12:00:00.000Z",
  title: "Título antigo",
  profile: { inferred: [] },
  climate: null,
  places: [],
  days: [{ n: 1, title: "Dia 1", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
  ...over,
});

const mkPlace = (id: string, name: string, over: Partial<Place> = {}): Place => ({ id, name, kind: "museum", latitude: 0, longitude: 0, distanceM: 0, ...over });

const range = { low: 0, high: 0 };

const setup = async (trip: Trip = baseTrip()) => {
  const store = createTripStore(mkdtempSync(join(tmpdir(), "service-")));
  await store.save(trip);
  return store;
};

const rename = (title: string): TripOp => ({ kind: "renameTrip", title });
const run = (store: Awaited<ReturnType<typeof setup>>, baseVersion: number, ops: TripOp[]) =>
  runOps({ store, tripId: ID, baseVersion, ops, source: "ui", ctx: {} });

describe("runOps e undoTrip", () => {
  it("viagem antiga sem version: a 1ª operação vira version 1 e o desfazer volta ao estado antigo", async () => {
    const store = await setup();
    const r = await run(store, 0, [rename("Novo")]);
    expect(r.trip.version).toBe(1);
    expect(r.trip.title).toBe("Novo");
    expect(r.changes).toHaveLength(1);
    expect(await store.versionCount(ID)).toBe(1);
    expect((await store.get(ID))?.title).toBe("Novo");

    const u = await undoTrip({ store, tripId: ID, baseVersion: 1 });
    expect(u.trip.title).toBe("Título antigo");
    expect(u.trip.version).toBe(2);
    expect(u.label).toBe("Viagem renomeada.");
    expect(await store.versionCount(ID)).toBe(0);
    expect(await store.get(ID)).toEqual(u.trip);
  });

  it("op, op, desfazer, op, desfazer, desfazer: restaura o conteúdo certo e os números só crescem", async () => {
    const store = await setup();
    await run(store, 0, [rename("A")]); // v1, histórico [0]
    await run(store, 1, [rename("B")]); // v2, histórico [0,1]
    const u1 = await undoTrip({ store, tripId: ID, baseVersion: 2 }); // volta "A", v3, histórico [0]
    expect(u1.trip.title).toBe("A");
    expect(u1.trip.version).toBe(3);
    await run(store, 3, [rename("C")]); // v4, histórico [0,3]
    expect(await store.versionCount(ID)).toBe(2);
    const u2 = await undoTrip({ store, tripId: ID, baseVersion: 4 });
    expect(u2.trip.title).toBe("A");
    expect(u2.trip.version).toBe(5);
    const u3 = await undoTrip({ store, tripId: ID, baseVersion: 5 });
    expect(u3.trip.title).toBe("Título antigo");
    expect(u3.trip.version).toBe(6);
    expect(await store.versionCount(ID)).toBe(0);
  });

  it("baseVersion velha: TripConflictError, arquivo e histórico intactos", async () => {
    const store = await setup(baseTrip({ version: 3 }));
    const err = await run(store, 0, [rename("X")]).catch((e) => e);
    expect(err).toBeInstanceOf(TripConflictError);
    expect(err.current).toBe(3);
    expect((await store.get(ID))?.title).toBe("Título antigo");
    expect((await store.get(ID))?.version).toBe(3);
    expect(await store.versionCount(ID)).toBe(0);
    await expect(undoTrip({ store, tripId: ID, baseVersion: 0 })).rejects.toBeInstanceOf(TripConflictError);
  });

  it("2ª operação inválida: rejeita e nada muda (versão, arquivo, histórico)", async () => {
    const store = await setup(baseTrip({ version: 2 }));
    await expect(run(store, 2, [rename("Mudou"), { kind: "removeItem", day: 9, index: 0 }])).rejects.toThrow();
    const after = await store.get(ID);
    expect(after?.title).toBe("Título antigo");
    expect(after?.version).toBe(2);
    expect(await store.versionCount(ID)).toBe(0);
  });

  it("undoTrip sem histórico: NoHistoryError localizado", async () => {
    const store = await setup();
    const err = await undoTrip({ store, tripId: ID, baseVersion: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(NoHistoryError);
    expect(err.message).toBe("Não há o que desfazer.");
    const en = await setup(baseTrip({ lang: "en" }));
    await expect(undoTrip({ store: en, tripId: ID, baseVersion: 0 })).rejects.toThrow("Nothing to undo.");
  });

  it("viagem inexistente: TripOpError", async () => {
    const store = createTripStore(mkdtempSync(join(tmpdir(), "service-")));
    await expect(run(store, 0, [rename("X")])).rejects.toBeInstanceOf(TripOpError);
    await expect(undoTrip({ store, tripId: ID, baseVersion: 0 })).rejects.toThrow("Viagem não encontrada.");
  });

  it("duas operações concorrentes com a mesma baseVersion: uma vence, a outra conflita", async () => {
    const store = await setup();
    const results = await Promise.allSettled([run(store, 0, [rename("Um")]), run(store, 0, [rename("Dois")])]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(TripConflictError);
    expect((await store.get(ID))?.version).toBe(1);
    expect(await store.versionCount(ID)).toBe(1);
  });

  it("devolve os achados da viagem nova (lugar fechado no dia)", async () => {
    const place = mkPlace("P1", "Museu", { closedDays: ["mon"] });
    const trip = baseTrip({
      places: [place],
      days: [
        { n: 1, title: "Dia 1", summary: "", items: [] },
        { n: 2, title: "Dia 2", summary: "", items: [{ slot: "morning", placeId: "P1", title: "Museu", note: "", walkMinFromPrev: null }] },
      ],
      frame: {
        version: 1,
        status: "approved",
        currency: "BRL",
        people: { adults: 2, children: 0, childrenAges: [] },
        dates: { start: "2026-06-07", end: "2026-06-14", example: false }, // domingo; dia 2 é segunda
        iata: { from: "GRU", to: "LUG" },
        bases: [],
        legs: [],
        flights: { options: [], source: "estimate", chosen: 0 },
        car: { perBase: {} },
        estimates: { foodPerDayPerPerson: range, localTransportPerDayPerPerson: range, carPerDay: range, nightly: range },
        budget: { lines: [], total: range },
        notes: [],
      },
    });
    const store = await setup(trip);
    const r = await run(store, 0, [rename("Com achado")]);
    const closed = r.findings.filter((f) => f.check === "closedDay");
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ day: 2, placeId: "P1" });
  });
});

describe("rememberPlaces e updateTripMeta", () => {
  it("rememberPlaces acrescenta lugares novos sem mudar version nem histórico", async () => {
    const store = await setup(baseTrip({ version: 4, places: [mkPlace("P1", "Velho")] }));
    const fresh = [mkPlace("P1", "Repetido"), mkPlace("P2", "Novo")];
    await rememberPlaces({ store, tripId: ID, places: fresh });
    const after = await store.get(ID);
    expect(after?.places.map((p) => p.id)).toEqual(["P1", "P2"]);
    expect(after?.places[0].name).toBe("Velho");
    expect(after?.version).toBe(4);
    expect(await store.versionCount(ID)).toBe(0);
  });

  it("updateTripMeta troca o shareToken sem mexer na version nem no histórico", async () => {
    const store = await setup(baseTrip({ version: 2 }));
    const token = "t".repeat(24);
    const next = await updateTripMeta({ store, tripId: ID, patch: { shareToken: token } });
    expect(next.shareToken).toBe(token);
    const after = await store.get(ID);
    expect(after?.shareToken).toBe(token);
    expect(after?.version).toBe(2);
    expect(await store.versionCount(ID)).toBe(0);
  });

  it("desfazer mantém o shareToken atual", async () => {
    const store = await setup();
    await run(store, 0, [rename("A")]);
    const token = "s".repeat(24);
    await updateTripMeta({ store, tripId: ID, patch: { shareToken: token } });
    const u = await undoTrip({ store, tripId: ID, baseVersion: 1 });
    expect(u.trip.shareToken).toBe(token);
  });
});
