import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Place } from "@/lib/tools/places";
import type { Trip } from "../schema";
import { createTripStore } from "../store";
import { NoHistoryError, TripConflictError, rememberPlaces, runOps, undoTrip, updateTripMeta } from "./service";
import { TripOpError, type TripOp } from "./ops";
import { applyOps } from "./apply";

// o lote real, com um gancho para o teste agir logo depois de o lote terminar
vi.mock("./apply", async (orig) => {
  const m = await orig<typeof import("./apply")>();
  return { ...m, applyOps: vi.fn(m.applyOps) };
});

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

describe("falhas e integridade do histórico", () => {
  it("save que falha depois do push: histórico e viagem salva ficam como antes", async () => {
    const store = await setup(baseTrip({ version: 2 }));
    const before = await store.get(ID);
    const spy = vi.spyOn(store, "save").mockRejectedValueOnce(new Error("disco cheio"));
    await expect(run(store, 2, [rename("Novo")])).rejects.toThrow("disco cheio");
    spy.mockRestore();
    expect(await store.versionCount(ID)).toBe(0);
    expect(await store.get(ID)).toEqual(before);
    // e o desfazer não vê entrada fantasma
    await expect(undoTrip({ store, tripId: ID, baseVersion: 2 })).rejects.toBeInstanceOf(NoHistoryError);
  });

  it("cancelado depois de o lote terminar (antes de salvar): TripOpError e nada salvo nem empilhado (M6)", async () => {
    const store = await setup(baseTrip({ version: 3 }));
    const before = await store.get(ID);
    const ctrl = new AbortController();
    const real = (await vi.importActual<typeof import("./apply")>("./apply")).applyOps;
    vi.mocked(applyOps).mockImplementationOnce(async (...a) => {
      const r = await real(...a);
      ctrl.abort();
      return r;
    });
    const save = vi.spyOn(store, "save");
    await expect(runOps({ store, tripId: ID, baseVersion: 3, ops: [rename("Novo")], source: "ui", ctx: { signal: ctrl.signal } })).rejects.toThrow(
      new TripOpError("Operação cancelada."),
    );
    expect(save).not.toHaveBeenCalled();
    expect(await store.versionCount(ID)).toBe(0);
    expect(await store.get(ID)).toEqual(before);
  });

  it("cancelado enquanto empilha a versão anterior: nada salvo e a entrada sai do histórico (M6)", async () => {
    const store = await setup(baseTrip({ version: 3, lang: "en" }));
    const before = await store.get(ID);
    const ctrl = new AbortController();
    const push = store.pushVersion.bind(store);
    vi.spyOn(store, "pushVersion").mockImplementationOnce(async (...a) => {
      await push(...a);
      ctrl.abort();
    });
    const save = vi.spyOn(store, "save");
    await expect(runOps({ store, tripId: ID, baseVersion: 3, ops: [rename("Novo")], source: "ui", ctx: { signal: ctrl.signal } })).rejects.toThrow("Operation cancelled.");
    expect(save).not.toHaveBeenCalled();
    expect(await store.versionCount(ID)).toBe(0);
    expect(await store.get(ID)).toEqual(before);
  });

  it("lote que gera viagem inválida no schema: rejeita antes de empilhar", async () => {
    const store = await setup(baseTrip({ version: 1 }));
    const before = await store.get(ID);
    // applyOps não valida o schema: o título longo demais só é recusado pelo TripSchema
    await expect(run(store, 1, [rename("x".repeat(200))])).rejects.toThrow();
    expect(await store.versionCount(ID)).toBe(0);
    expect(await store.get(ID)).toEqual(before);
  });

  it("undo usa o id pedido (não o do arquivo do histórico) e não grava outra viagem", async () => {
    const dir = mkdtempSync(join(tmpdir(), "service-"));
    const store = createTripStore(dir);
    await store.save(baseTrip());
    await run(store, 0, [rename("A")]);
    const file = join(dir, "versions", ID, "0.json");
    const raw = JSON.parse(readFileSync(file, "utf8"));
    raw.trip.id = "zzzzzzzzzz";
    writeFileSync(file, JSON.stringify(raw));
    const u = await undoTrip({ store, tripId: ID, baseVersion: 1 });
    expect(u.trip.id).toBe(ID);
    expect(u.trip.title).toBe("Título antigo");
    expect((await store.get(ID))?.title).toBe("Título antigo");
    expect(await store.get("zzzzzzzzzz")).toBeNull();
    expect(readdirSync(dir).filter((n) => n.endsWith(".json"))).toEqual([`${ID}.json`]);
  });

  it("undo não herda ownerId do histórico: a atual não tem dono, o resultado também não", async () => {
    const store = await setup(baseTrip({ ownerId: "dono-antigo" }));
    await run(store, 0, [rename("A")]);
    // a viagem atual perde o dono (ex.: metadado de acesso mudou depois)
    const cur = (await store.get(ID))!;
    const { ownerId: _o, ...semDono } = cur;
    void _o;
    await store.save(semDono as Trip);
    const u = await undoTrip({ store, tripId: ID, baseVersion: 1 });
    expect(u.trip.ownerId).toBeUndefined();
    expect((await store.get(ID))?.ownerId).toBeUndefined();
  });

  it("undo restaura frame, dias, lugares e perfil inteiros", async () => {
    const range = { low: 0, high: 0 };
    const frame = {
      version: 1,
      status: "approved" as const,
      currency: "BRL",
      people: { adults: 2, children: 0, childrenAges: [] },
      dates: { start: "2026-06-07", end: "2026-06-14", example: false },
      iata: { from: "GRU", to: "LUG" },
      bases: [{ id: "lugano", name: "Lugano", latitude: 46, longitude: 8.9, nights: 3, why: "", anchors: [], dayTrips: [], areas: [{ name: "Centro", latitude: 46, longitude: 8.9, why: "", stays: [] }], chosenArea: 0, chosenStay: null }],
      legs: [],
      flights: { options: [], source: "estimate" as const, chosen: 0 },
      car: { perBase: { lugano: { use: false, why: "" } } },
      estimates: { foodPerDayPerPerson: range, localTransportPerDayPerPerson: range, carPerDay: range, nightly: range },
      budget: { lines: [], total: range },
      notes: [],
    };
    const original = baseTrip({ frame, places: [mkPlace("P1", "Museu")], version: 5 });
    const store = await setup(original);
    const ops: TripOp[] = [
      { kind: "setCar", base: "lugano", use: true },
      { kind: "updateDay", day: 1, title: "Outro título" },
      { kind: "addItem", day: 1, slot: "morning", title: "Café novo", note: "", place: mkPlace("P9", "Café Novo", { kind: "cafe" }) },
      { kind: "addRule", rule: { text: "Sem pressa", kind: "free" } },
      { kind: "addFact", text: "Tenho carteira internacional" },
    ];
    const r = await run(store, 5, ops);
    expect(r.trip.profile.facts?.map((f) => f.text)).toEqual(["Tenho carteira internacional"]);
    expect(r.changes.at(-1)?.label).toBe("Fato anotado.");
    expect(r.trip.frame?.car.perBase.lugano.use).toBe(true);
    expect(r.trip.days[0].title).toBe("Outro título");
    expect(r.trip.places.map((p) => p.id)).toContain("P9");
    expect(r.trip.profile.rules).toHaveLength(1);

    const u = await undoTrip({ store, tripId: ID, baseVersion: 6 });
    const saved = (await store.get(ID))!;
    for (const t of [u.trip, saved]) {
      expect(t.frame).toEqual(original.frame);
      expect(t.days).toEqual(original.days);
      expect(t.places).toEqual(original.places);
      expect(t.profile).toEqual(original.profile);
    }
  });
});

describe("operações internas inválidas", () => {
  it("setDays com dia malformado → TripOpError e a viagem/versões ficam como estavam", async () => {
    const { exampleFrame } = await import("@/lib/frame/__fixtures__/frame");
    const trip = baseTrip({ days: [], stage: "frame", frame: { ...exampleFrame(), status: "approved" } });
    const store = await setup(trip);
    const before = await store.get(ID);
    const bad = { kind: "setDays", days: [{ n: "um" }], places: [], overview: { why: "", neighborhoods: [], checklist: [] }, climate: null } as unknown as TripOp;
    await expect(run(store, 0, [bad])).rejects.toBeInstanceOf(TripOpError);
    expect(await store.get(ID)).toEqual(before);
    expect(await store.versionCount(ID)).toBe(0);
  });
});

describe("desfazer não atravessa a montagem (I1a)", () => {
  const setDays = (title = "Chegada"): TripOp => ({
    kind: "setDays",
    days: [{ n: 1, type: "travel", title, summary: "", items: [] }],
    places: [],
    overview: { why: "", neighborhoods: [], checklist: [] },
    climate: null,
  });
  const draftFrame = async () => {
    const { exampleFrame } = await import("@/lib/frame/__fixtures__/frame");
    return baseTrip({ days: [], stage: "frame", frame: { ...exampleFrame(), status: "approved" } });
  };

  it("logo depois de montar: nada a desfazer, a viagem continua pronta e o histórico intacto", async () => {
    const store = await setup(await draftFrame());
    const built = await run(store, 0, [setDays()]);
    expect(built.trip.stage).toBe("ready");
    await expect(undoTrip({ store, tripId: ID, baseVersion: 1 })).rejects.toBeInstanceOf(NoHistoryError);
    const saved = (await store.get(ID))!;
    expect(saved.stage).toBe("ready");
    expect(saved.version).toBe(1);
    expect(saved.days.map((d) => d.title)).toEqual(["Chegada"]);
    // a versão de antes da montagem não é apagada nem restaurada
    expect(await store.versionCount(ID)).toBe(1);
  });

  it("depois de montar e mudar algo: desfaz a mudança, e o próximo desfazer não volta ao rascunho", async () => {
    const store = await setup(await draftFrame());
    await run(store, 0, [setDays()]);
    await run(store, 1, [rename("Novo")]);
    const u = await undoTrip({ store, tripId: ID, baseVersion: 2 });
    expect(u.trip.stage).toBe("ready");
    expect(u.trip.title).toBe("Título antigo");
    await expect(undoTrip({ store, tripId: ID, baseVersion: 3 })).rejects.toThrow("Não há o que desfazer.");
    expect((await store.get(ID))?.stage).toBe("ready");
  });

  it("no rascunho (entrevista e esqueleto) o desfazer continua valendo", async () => {
    const store = await setup(baseTrip({ days: [], stage: "interview" }));
    await run(store, 0, [{ kind: "setProfile", patch: { pacing: "slow" } }]);
    const u = await undoTrip({ store, tripId: ID, baseVersion: 1 });
    expect(u.trip.stage).toBe("interview");
    expect(u.trip.profile.pacing).toBeUndefined();
  });
});

describe("review como metadado", () => {
  const review = { findings: [], at: "2026-12-10T10:00:00.000Z", dismissed: ["a"], runs: { date: "2026-12-10", count: 1 } };

  it("updateTripMeta grava review sem versão nova nem histórico, e o desfazer não o desfaz", async () => {
    const store = await setup();
    await updateTripMeta({ store, tripId: ID, patch: { review } });
    const saved = await store.get(ID);
    expect(saved?.review).toEqual(review);
    expect(saved?.version).toBeUndefined();
    expect(await store.versionCount(ID)).toBe(0);

    await run(store, 0, [rename("Novo")]);
    const u = await undoTrip({ store, tripId: ID, baseVersion: 1 });
    expect(u.trip.review).toEqual(review);
  });
});
