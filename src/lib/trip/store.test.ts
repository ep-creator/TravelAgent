import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { MAX_VERSIONS, createTripStore, isTripId, newTripId, withTripLock } from "./store";
import { TripSchema, tripStage, tripVersion, type Trip } from "./schema";

const trip = (id: string): Trip => ({
  id,
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { inferred: [] },
  climate: null,
  places: [],
  days: [{ n: 1, title: "Dia 1", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
});

describe("ids de viagem", () => {
  it("gera ids de 10 caracteres seguros para URL", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newTripId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(isTripId(id)).toBe(true);
  });

  it("rejeita ids que poderiam sair da pasta", () => {
    expect(isTripId("../../etc/x")).toBe(false);
    expect(isTripId("abc")).toBe(false);
    expect(isTripId("abcdefghi/")).toBe(false);
  });
});

describe("createTripStore", () => {
  it("salva e lê de volta", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-"));
    const store = createTripStore(dir);
    await store.save(trip("abcdefghij"));
    expect(await store.get("abcdefghij")).toEqual(trip("abcdefghij"));
    expect(existsSync(join(dir, "abcdefghij.json"))).toBe(true);
  });

  it("devolve null para id inválido, inexistente ou arquivo corrompido", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-"));
    const store = createTripStore(dir);
    expect(await store.get("../secret00")).toBeNull();
    expect(await store.get("zzzzzzzzzz")).toBeNull();
    writeFileSync(join(dir, "broken0000.json"), "{nope");
    expect(await store.get("broken0000")).toBeNull();
  });

  it("não salva viagem com id inválido", async () => {
    const store = createTripStore(mkdtempSync(join(tmpdir(), "trips-")));
    await expect(store.save(trip("../evil000"))).rejects.toThrow();
  });

  it("lista viagens ordenadas da mais recente para a mais antiga, ignorando inválidas", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-list-"));
    const store = createTripStore(dir);
    expect(await createTripStore(join(dir, "missing")).list()).toEqual([]);
    await store.save({
      ...trip("aaaaaaaaaa"),
      createdAt: "2026-10-01T10:00:00.000Z",
      profile: { destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14, kind: "city" }, inferred: [] },
      places: [{ id: "p1", name: "Belém", kind: "sight", latitude: 38.69, longitude: -9.2, distanceM: 0, image: "https://example.com/belem.jpg" }],
      days: [{ n: 1, title: "Dia 1", summary: "", items: [{ slot: "morning", placeId: "p1", title: "Belém", note: "", walkMinFromPrev: null, role: "anchor" }] }],
    });
    await store.save({
      ...trip("bbbbbbbbbb"),
      createdAt: "2026-10-05T10:00:00.000Z",
      coverImage: "https://example.com/sf.jpg",
      profile: { destination: { name: "San Francisco", latitude: 37.77, longitude: -122.42, kind: "city" }, inferred: [] },
    });
    writeFileSync(join(dir, "broken0000.json"), "{bad json");

    const list = await store.list();
    expect(list.map((t) => t.id)).toEqual(["bbbbbbbbbb", "aaaaaaaaaa"]);
    expect(list[0]).toMatchObject({ destination: "San Francisco", coverImage: "https://example.com/sf.jpg", daysCount: 1, placedStops: 0 });
    expect(list[1]).toMatchObject({ destination: "Lisboa", coverImage: "https://example.com/belem.jpg", placedStops: 1 });
  });

  it("remove apaga a viagem e duplicate cria cópia com novo id e título customizado", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-mgr-"));
    const store = createTripStore(dir);
    await store.save({
      ...trip("aaaaaaaaaa"),
      profile: { destination: { name: "Zurique", latitude: 47.37, longitude: 8.54, kind: "city" }, inferred: [] },
    });

    const copy = await store.duplicate("aaaaaaaaaa");
    expect(copy).not.toBeNull();
    expect(copy!.id).not.toBe("aaaaaaaaaa");
    expect(copy!.title).toBe("Zurique (cópia)");

    const listed = await store.list();
    expect(listed.map((x) => x.destination)).toContain("Zurique (cópia)");

    expect(await store.remove("aaaaaaaaaa")).toBe(true);
    expect(await store.get("aaaaaaaaaa")).toBeNull();
    expect(await store.remove("aaaaaaaaaa")).toBe(false);
    expect(await store.remove("../evil000")).toBe(false);
  });

  it("duplicate usa sufixo ' (copy)' em viagem em inglês e 'Trip' como fallback", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-en-"));
    const store = createTripStore(dir);
    await store.save({ ...trip("cccccccccc"), lang: "en" });
    const copy = await store.duplicate("cccccccccc");
    expect(copy?.title).toBe("Trip (copy)");
    const listedEn = await store.list(12, { locale: "en" });
    expect(listedEn.map((x) => x.destination)).toContain("Trip (copy)");
  });
});

describe("versão, histórico e trava", () => {
  const meta = { source: "ui" as const, label: "x" };

  it("guarda só as MAX_VERSIONS mais recentes e desfaz da mais nova", async () => {
    const store = createTripStore(mkdtempSync(join(tmpdir(), "trips-")));
    for (let v = 0; v <= 21; v++) await store.pushVersion({ ...trip("abcdefghij"), version: v }, { ...meta, label: `v${v}` });
    expect(MAX_VERSIONS).toBe(20);
    expect(await store.versionCount("abcdefghij")).toBe(20);
    const a = await store.popVersion("abcdefghij");
    expect(a?.trip.version).toBe(21);
    expect(a?.label).toBe("v21");
    expect((await store.popVersion("abcdefghij"))?.trip.version).toBe(20);
    expect(await store.versionCount("abcdefghij")).toBe(18);
  });

  it("popVersion sem histórico devolve null", async () => {
    const store = createTripStore(mkdtempSync(join(tmpdir(), "trips-")));
    expect(await store.popVersion("abcdefghij")).toBeNull();
    expect(await store.versionCount("abcdefghij")).toBe(0);
  });

  it("versões não aparecem em list e remove apaga o histórico", async () => {
    const store = createTripStore(mkdtempSync(join(tmpdir(), "trips-")));
    await store.save(trip("abcdefghij"));
    await store.pushVersion({ ...trip("abcdefghij"), version: 0 }, meta);
    expect((await store.list()).map((t) => t.id)).toEqual(["abcdefghij"]);
    expect(await store.remove("abcdefghij")).toBe(true);
    expect(await store.versionCount("abcdefghij")).toBe(0);
  });

  it("withTripLock serializa o mesmo id, deixa ids diferentes sobrepor e sobrevive a falha", async () => {
    const order: string[] = [];
    const task = (name: string, ms: number, fail = false) => async () => {
      order.push(`${name}:start`);
      await new Promise((r) => setTimeout(r, ms));
      order.push(`${name}:end`);
      if (fail) throw new Error("boom");
      return name;
    };
    const first = withTripLock("aaaaaaaaaa", task("a1", 30, true));
    const second = withTripLock("aaaaaaaaaa", task("a2", 0));
    const other = withTripLock("bbbbbbbbbb", task("b1", 0));
    await expect(first).rejects.toThrow("boom");
    expect(await second).toBe("a2");
    await other;
    expect(order.indexOf("a2:start")).toBeGreaterThan(order.indexOf("a1:end"));
    expect(order.indexOf("b1:start")).toBeLessThan(order.indexOf("a1:end"));
  });

  it("claimUnowned grava sob a trava: não perde a edição de quem a segura (M-b)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-claim-"));
    const store = createTripStore(dir);
    await store.save(trip("claimAAAAA"));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let read!: () => void;
    const readDone = new Promise<void>((r) => (read = r));
    const holder = withTripLock("claimAAAAA", async () => {
      const t = (await store.get("claimAAAAA"))!;
      read();
      await gate;
      await store.save({ ...t, title: "Editada" });
    });
    await readDone;
    const claim = store.claimUnowned("user-1");
    setTimeout(release, 50);
    await holder;
    expect(await claim).toBe(1);
    expect(await store.get("claimAAAAA")).toMatchObject({ title: "Editada", ownerId: "user-1" });
  });

  it("popVersion avisa no console (id e arquivo) ao pular uma versão corrompida (M-g)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-corrupt-"));
    const store = createTripStore(dir);
    await store.pushVersion({ ...trip("corruptAAA"), title: "boa" }, { source: "ui", label: "x" });
    writeFileSync(join(dir, "versions", "corruptAAA", "5.json"), "{ not json", "utf8");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const popped = await store.popVersion("corruptAAA");
      expect(popped?.trip.title).toBe("boa");
      expect(warn).toHaveBeenCalledTimes(1);
      const text = warn.mock.calls[0].map(String).join(" ");
      expect(text).toContain("corruptAAA");
      expect(text).toContain("5.json");
    } finally {
      warn.mockRestore();
    }
  });

  it("list leva a versão de cada viagem (sem version = 0) (M-f)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-listv-"));
    const store = createTripStore(dir);
    await store.save({ ...trip("listvAAAAA"), version: 3 });
    await store.save(trip("listvBBBBB"));
    const byId = new Map((await store.list()).map((t) => [t.id, t.version]));
    expect(byId.get("listvAAAAA")).toBe(3);
    expect(byId.get("listvBBBBB")).toBe(0);
  });

  it("schema aceita viagem sem version e item lodging; tripVersion padrão 0", () => {
    const t = trip("abcdefghij");
    t.days[0].items.push({ slot: "morning", placeId: null, title: "Hotel", note: "", walkMinFromPrev: null, role: "lodging" });
    const parsed = TripSchema.parse(t);
    expect(tripVersion(parsed)).toBe(0);
    expect(tripVersion({ ...parsed, version: 3 })).toBe(3);
  });
});

describe("estágio da viagem", () => {
  const draft = (extra: Partial<Trip> = {}): unknown => ({ ...trip("abcdefghij"), days: [], ...extra });

  it("rascunho em entrevista aceita days vazio", () => {
    const parsed = TripSchema.safeParse(draft({ stage: "interview" }));
    expect(parsed.success).toBe(true);
    expect(parsed.success && tripStage(parsed.data)).toBe("interview");
  });
  it("frame aceita days vazio", () => {
    expect(TripSchema.safeParse(draft({ stage: "frame" })).success).toBe(true);
  });
  it("ready com days vazio falha", () => {
    expect(TripSchema.safeParse(draft({ stage: "ready" })).success).toBe(false);
  });
  it("sem estágio (viagem antiga = pronta) com days vazio falha", () => {
    expect(TripSchema.safeParse(draft()).success).toBe(false);
    expect(tripStage(trip("abcdefghij"))).toBe("ready");
  });
  it("list devolve o rascunho com stage e 0 dias", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trips-"));
    const store = createTripStore(dir);
    await store.save(draft({ stage: "interview" }) as Trip);
    await store.save(trip("klmnopqrst"));
    const list = await store.list();
    const d = list.find((t) => t.id === "abcdefghij")!;
    expect(d.stage).toBe("interview");
    expect(d.daysCount).toBe(0);
    expect(d.coverImage).toBeUndefined();
    expect(list.find((t) => t.id === "klmnopqrst")!.stage).toBe("ready");
  });
});

describe("review malformado", () => {
  it("a viagem carrega sem review quando o review está estragado", async () => {
    const { TripSchema } = await import("./schema");
    const base = { id: "abcdefghij", createdAt: "x", profile: { inferred: [] }, climate: null, places: [], days: [{ n: 1, title: "d", summary: "", items: [] }], overview: { why: "", neighborhoods: [], checklist: [] } };
    const r = TripSchema.safeParse({ ...base, review: { findings: "nope", runs: 3 } });
    expect(r.success).toBe(true);
    expect(r.success && r.data.review).toBeUndefined();
  });
});
