import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModel } from "ai";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { runOps, updateTripMeta } from "@/lib/trip/engine/service";
import { createTripStore } from "@/lib/trip/store";
import { defaultChatStore } from "@/lib/chat/store";
import { findingId } from "./policy";
import type { ReviewFinding } from "./schema";
import { dismissFinding, ReviewBusyError, ReviewCapError, reviewTrip, storedFindings } from "./service";
import { runReview } from "./run";

vi.mock("./run", () => ({ runReview: vi.fn() }));
const mockRun = vi.mocked(runReview);

const ID = "abcdefghij";
const model = {} as LanguageModel;
const NOW = new Date("2026-12-10T10:00:00.000Z");

const mk = (over: Partial<ReviewFinding> & { message: string }): ReviewFinding => {
  const f = { category: "logistics", severity: "medium", action: "warn", day: 1, ...over } as ReviewFinding;
  return { ...f, id: findingId(f) };
};
const autoFix = mk({ message: "Mover o passeio da manhã para a tarde.", action: "auto", fix: [{ kind: "updateItem", day: 1, index: 0, patch: { slot: "afternoon" } }] });
const warnOnly = mk({ message: "Leve o passaporte.", category: "documents", day: undefined });

let store: ReturnType<typeof createTripStore>;
beforeEach(async () => {
  mockRun.mockReset();
  vi.spyOn(process, "cwd").mockReturnValue(mkdtempSync(join(tmpdir(), "review-svc-")));
  store = createTripStore(mkdtempSync(join(tmpdir(), "review-store-")));
  await store.save(lodgingTrip());
});

const review = (now = NOW) => reviewTrip({ store, tripId: ID, model, locale: "pt", now });

describe("reviewTrip", () => {
  it("aplica a correção auto num lote (versão +1, histórico auto), tira da lista e devolve em applied", async () => {
    mockRun.mockResolvedValue([autoFix, warnOnly]);
    const push = vi.spyOn(store, "pushVersion");
    const r = await review();
    expect(r.applied).toHaveLength(1);
    expect(r.findings.map((f) => f.id)).toEqual([warnOnly.id]);

    const trip = (await store.get(ID))!;
    expect(trip.version).toBe(1);
    expect(trip.days[0].items.find((i) => i.title === "Passeio na Alfama")?.slot).toBe("afternoon");
    expect(trip.review?.findings.map((f) => f.id)).toEqual([warnOnly.id]);
    expect(trip.review?.at).toBe(NOW.toISOString());
    expect(trip.review?.runs).toEqual({ date: "2026-12-10", count: 1 });
    expect(await store.versionCount(ID)).toBe(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][1].source).toBe("auto");
  });

  it("grava na conversa uma linha com o prefixo da correção automática, só quando aplicou algo", async () => {
    mockRun.mockResolvedValue([warnOnly]);
    await review();
    expect(await defaultChatStore().get(ID)).toEqual([]);

    mockRun.mockResolvedValue([autoFix]);
    await review();
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(1);
    expect(chat[0].metadata).toEqual({ log: true });
    expect((chat[0].parts[0] as { text: string }).text).toMatch(/^\(Correção automática da revisão\) /);
  });

  it("lote auto que falha no motor: nada aplicado, o achado vira ask com a mesma correção e o mesmo id", async () => {
    const bad = mk({ message: "Mover o item 9.", action: "auto", fix: [{ kind: "updateItem", day: 1, index: 9, patch: { slot: "afternoon" } }] });
    mockRun.mockResolvedValue([autoFix, bad]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await review();
    expect(r.applied).toEqual([]);
    expect(r.findings.map((f) => [f.id, f.action])).toEqual([
      [autoFix.id, "ask"],
      [bad.id, "ask"],
    ]);
    expect(r.findings[0].fix).toEqual(autoFix.fix);
    const trip = (await store.get(ID))!;
    expect(trip.version ?? 0).toBe(0);
    expect(await store.versionCount(ID)).toBe(0);
    expect(trip.review?.findings).toHaveLength(2);
  });

  it("conflito de versão (a viagem mudou durante a revisão): nada aplicado, achado vira ask", async () => {
    mockRun.mockImplementation(async () => {
      await runOps({ store, tripId: ID, baseVersion: 0, ops: [{ kind: "renameTrip", title: "Outra aba" }], source: "ui", ctx: {} });
      return [autoFix];
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await review();
    expect(r.applied).toEqual([]);
    expect(r.findings).toEqual([{ ...autoFix, action: "ask" }]);
    const trip = (await store.get(ID))!;
    expect(trip.version).toBe(1);
    expect(trip.title).toBe("Outra aba");
    expect(trip.days[0].items.find((i) => i.title === "Passeio na Alfama")?.slot).toBe("morning");
  });

  it("achado dispensado não volta: o id vai a runReview em dismissed", async () => {
    mockRun.mockResolvedValue([warnOnly]);
    await review();
    await dismissFinding({ store, tripId: ID, id: warnOnly.id });
    expect(storedFindings((await store.get(ID))!)).toEqual([]);
    mockRun.mockResolvedValue([]);
    await review();
    expect(mockRun.mock.calls[1][0].dismissed).toEqual([warnOnly.id]);
    expect((await store.get(ID))?.review?.dismissed).toEqual([warnOnly.id]);
  });

  it("a 4ª revisão no mesmo dia lança ReviewCapError sem chamar o modelo; no dia seguinte volta", async () => {
    mockRun.mockResolvedValue([]);
    for (let i = 0; i < 3; i++) await review();
    expect(mockRun).toHaveBeenCalledTimes(3);
    await expect(review()).rejects.toBeInstanceOf(ReviewCapError);
    expect(mockRun).toHaveBeenCalledTimes(3);
    await expect(review()).rejects.toThrow("Já revisei esta viagem 3 vezes hoje; tente amanhã.");
    await expect(reviewTrip({ store, tripId: ID, model, locale: "en", now: NOW })).rejects.toThrow("I've already reviewed this trip 3 times today; try tomorrow.");
    await review(new Date("2026-12-11T00:00:01.000Z"));
    expect(mockRun).toHaveBeenCalledTimes(4);
    expect((await store.get(ID))?.review?.runs).toEqual({ date: "2026-12-11", count: 1 });
  });

  it("falha do modelo não gasta o teto e não mexe na viagem", async () => {
    mockRun.mockRejectedValue(new Error("quota"));
    await expect(review()).rejects.toThrow("quota");
    expect((await store.get(ID))?.review).toBeUndefined();
    mockRun.mockResolvedValue([]);
    await review(); // o bloqueio de "em andamento" foi liberado
  });

  it("uma revisão por viagem de cada vez", async () => {
    let release!: () => void;
    mockRun.mockImplementation(() => new Promise((res) => (release = () => res([]))));
    const first = review();
    await vi.waitFor(() => expect(mockRun).toHaveBeenCalled());
    await expect(review()).rejects.toBeInstanceOf(ReviewBusyError);
    release();
    await first;
  });

  it("viagem antiga sem review: storedFindings vazio", async () => {
    expect(storedFindings((await store.get(ID))!)).toEqual([]);
  });

  it("dismissFinding guarda no máximo 200 (os mais recentes) e é idempotente", async () => {
    const seed = Array.from({ length: 200 }, (_, i) => `x${i}`);
    await updateTripMeta({ store, tripId: ID, patch: { review: { findings: [], at: "", dismissed: seed, runs: { date: "", count: 0 } } } });
    for (let i = 200; i < 205; i++) await dismissFinding({ store, tripId: ID, id: `x${i}` });
    await dismissFinding({ store, tripId: ID, id: "x204" });
    const d = (await store.get(ID))!.review!.dismissed;
    expect(d).toHaveLength(200);
    expect(d[0]).toBe("x5");
    expect(d.filter((x) => x === "x204")).toHaveLength(1);
  });
});
