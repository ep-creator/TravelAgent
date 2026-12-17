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
import { chatAnswers, closedFindings, dismissFinding, flattenAnswer, ignoredIds, reopenFinding, resolvedIds, MAX_RUNS_PER_DAY, neutralizeStale, ReviewBusyError, ReviewCapError, reviewTrip, storedFindings } from "./service";
import { REVIEW_TEXT } from "./service.text";
import { runReview } from "./run";
import { countByDay, reviewChatMeta } from "./chat";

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

  it("sem achado nem correção: a conversa não ganha mensagem", async () => {
    mockRun.mockResolvedValue([]);
    await review();
    expect(await defaultChatStore().get(ID)).toEqual([]);
  });

  it("achados novos: a conversa ganha uma mensagem da assistente com o resumo e metadata.review (versão, ids, textos)", async () => {
    const ask = mk({ message: "Trocar o carro?", action: "ask", day: undefined, baseId: "b1", fix: [{ kind: "setCar", base: "b1", use: false }] });
    mockRun.mockResolvedValue([ask, warnOnly]);
    await review();
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(1);
    expect(chat[0].role).toBe("assistant");
    expect(chat[0].parts).toEqual([{ type: "text", text: "Revisei a viagem: 1 pergunta, 1 aviso." }]);
    expect(chat[0].metadata).toEqual({ review: { version: 0, ids: [ask.id, warnOnly.id], texts: [ask.message, warnOnly.message] } });
    expect(reviewChatMeta(chat[0])).toEqual({ version: 0, ids: [ask.id, warnOnly.id], texts: [ask.message, warnOnly.message] });
  });

  it("os mesmos achados de novo, sem correção: nada é acrescentado; um achado novo acrescenta com todos os abertos", async () => {
    mockRun.mockResolvedValue([warnOnly]);
    await review();
    await review(new Date("2026-12-10T11:00:00.000Z"));
    expect(await defaultChatStore().get(ID)).toHaveLength(1);

    const other = mk({ message: "Reserve a Última Ceia.", category: "bookings", day: 2 });
    mockRun.mockResolvedValue([warnOnly, other]);
    await review(new Date("2026-12-10T12:00:00.000Z"));
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(2);
    expect(reviewChatMeta(chat[1])?.ids).toEqual([warnOnly.id, other.id]);
    expect((chat[1].parts[0] as { text: string }).text).toBe("Revisei a viagem: 2 avisos.");
  });

  it("correção automática: a mensagem leva os rótulos em applied, a versão depois do lote e o resumo diz o que foi corrigido", async () => {
    mockRun.mockResolvedValue([autoFix]);
    const r = await review();
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(1);
    const meta = reviewChatMeta(chat[0])!;
    expect(meta.version).toBe(1);
    expect(meta.ids).toEqual([]);
    expect(meta.applied).toEqual(r.applied.map((a) => a.label));
    expect((chat[0].parts[0] as { text: string }).text).toBe(`Revisei a viagem. Corrigi sozinho: ${r.applied.map((a) => a.label).join(" ")}`);
    // nenhuma linha de registro separada
    expect(chat.some((m) => (m.metadata as { log?: boolean } | undefined)?.log)).toBe(false);
  });

  it("viagem em inglês: o resumo sai em inglês", async () => {
    await store.save({ ...lodgingTrip(), lang: "en" });
    mockRun.mockResolvedValue([warnOnly]);
    await review();
    expect(((await defaultChatStore().get(ID))[0].parts[0] as { text: string }).text).toBe("I reviewed the trip: 1 warning.");
  });

  it("lote auto que falha no motor: nada aplicado, o achado vira ask com a mesma correção e o mesmo id", async () => {
    const bad = mk({ message: "Mover o item 9.", day: 2, action: "auto", fix: [{ kind: "updateItem", day: 2, index: 9, patch: { slot: "afternoon" } }] });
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

  it("falha do modelo ainda conta no teto; a viagem não muda além da reserva", async () => {
    mockRun.mockRejectedValue(new Error("quota"));
    await expect(review()).rejects.toThrow("quota");
    const r = (await store.get(ID))!.review!;
    expect(r.runs).toEqual({ date: "2026-12-10", count: 1 });
    expect(r.findings).toEqual([]);
    mockRun.mockResolvedValue([]);
    await review(); // o bloqueio de "em andamento" foi liberado
    expect((await store.get(ID))?.review?.runs.count).toBe(2);
  });

  it("recusa por 'em andamento' não gasta a vaga", async () => {
    let release!: () => void;
    mockRun.mockImplementation(() => new Promise((res) => (release = () => res([]))));
    const first = review();
    await vi.waitFor(() => expect(mockRun).toHaveBeenCalled(), { timeout: 30_000 });
    await expect(review()).rejects.toBeInstanceOf(ReviewBusyError);
    expect((await store.get(ID))?.review?.runs.count).toBe(1);
    release();
    await first;
  });

  it("version: sem lote é a versão do início; com lote, a de depois", async () => {
    mockRun.mockResolvedValue([warnOnly]);
    expect((await review()).version).toBe(0);
    expect((await store.get(ID))?.review?.version).toBe(0);
    mockRun.mockResolvedValue([autoFix]);
    const r = await review();
    expect(r.version).toBe(1);
    expect((await store.get(ID))?.review?.version).toBe(1);
  });

  it("com lote aplicado, ask por dia/posição vira warn sem correção (mesmo id); ask por base fica", async () => {
    const byIndex = mk({ message: "Mover Sintra.", day: 3, action: "ask", fix: [{ kind: "moveToDay", fromDay: 3, index: 0, toDay: 1 }] });
    const byOptions = mk({ message: "Trocar Ribeira.", day: 4, action: "ask", options: [{ label: "x", ops: [{ kind: "removeItem", day: 4, index: 0 }] }] });
    const byBase = mk({ message: "Menos noites.", day: 5, action: "ask", fix: [{ kind: "setNights", base: "porto", nights: 1 }] });
    mockRun.mockResolvedValue([autoFix, byIndex, byOptions, byBase]);
    const r = await review();
    const by = Object.fromEntries(r.findings.map((f) => [f.id, f]));
    expect(by[byIndex.id].action).toBe("warn");
    expect(by[byIndex.id].fix).toBeUndefined();
    expect(by[byIndex.id].message).toBe("Mover Sintra. (revise de novo para corrigir)");
    expect(by[byOptions.id].options).toBeUndefined();
    expect(by[byOptions.id].action).toBe("warn");
    expect(by[byBase.id].action).toBe("ask");
    expect(by[byBase.id].fix).toEqual(byBase.fix);
  });

  it("sem lote aplicado, ask por posição continua ask; em inglês o aviso é em inglês", async () => {
    const byIndex = mk({ message: "Move Sintra.", day: 3, action: "ask", fix: [{ kind: "moveToDay", fromDay: 3, index: 0, toDay: 1 }] });
    mockRun.mockResolvedValue([byIndex]);
    expect((await review()).findings[0].action).toBe("ask");
    mockRun.mockResolvedValue([autoFix, byIndex]);
    const r = await reviewTrip({ store, tripId: ID, model, locale: "en", now: NOW });
    expect(r.findings[0].message).toBe("Move Sintra. (review again to fix)");
  });

  it("uma revisão por viagem de cada vez", async () => {
    let release!: () => void;
    mockRun.mockImplementation(() => new Promise((res) => (release = () => res([]))));
    const first = review();
    await vi.waitFor(() => expect(mockRun).toHaveBeenCalled(), { timeout: 30_000 });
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
  it("dismissFinding com resolved: entra em dismissed e em resolved; ignoredIds devolve só os ignorados", async () => {
    await dismissFinding({ store, tripId: ID, id: "ign" });
    await dismissFinding({ store, tripId: ID, id: "res", resolved: true });
    const r = (await store.get(ID))!.review!;
    expect(r.dismissed).toEqual(["ign", "res"]);
    expect(r.resolved).toEqual(["res"]);
    expect(ignoredIds(r)).toEqual(["ign"]);
    // ignorado de novo depois de resolvido: volta a ser ignorado
    await dismissFinding({ store, tripId: ID, id: "res" });
    expect(ignoredIds((await store.get(ID))!.review)).toEqual(["ign", "res"]);
    expect(ignoredIds(undefined)).toEqual([]);
  });
  it("M2: resolved é sempre parte de dismissed (o teto tira dos dois); resolvedIds inclui os corrigidos sozinhos", async () => {
    const seed = Array.from({ length: 200 }, (_, i) => `x${i}`);
    await updateTripMeta({
      store,
      tripId: ID,
      patch: { review: { findings: [], at: "", dismissed: seed, resolved: ["x0", "x1", "x150"], autoApplied: ["auto1"], runs: { date: "", count: 0 } } },
    });
    await dismissFinding({ store, tripId: ID, id: "novo", resolved: true });
    await dismissFinding({ store, tripId: ID, id: "outro" });
    const r = (await store.get(ID))!.review!;
    expect(r.dismissed).toHaveLength(200);
    expect(r.resolved).toEqual(["x150", "novo"]);
    expect(r.resolved!.every((id) => r.dismissed.includes(id))).toBe(true);
    expect(resolvedIds(r)).toEqual(["x150", "novo", "auto1"]);
    expect(resolvedIds(undefined)).toEqual([]);
  });
  it("I5: dois auto no mesmo dia: só o primeiro entra no lote; o outro vira ask e, com o lote aplicado, warn", async () => {
    const sameDay = mk({ message: "Trocar a ordem do dia 1.", action: "auto", fix: [{ kind: "moveItem", day: 1, index: 1, toIndex: 0 }] });
    mockRun.mockResolvedValue([autoFix, sameDay]);
    const r = await review();
    expect(r.applied.map((a) => a.id)).toEqual([autoFix.id]);
    const left = r.findings.find((f) => f.id === sameDay.id)!;
    expect(left.action).toBe("warn");
    expect(left.fix).toBeUndefined();
    expect((await store.get(ID))?.version).toBe(1);
  });

  it("I8: o que foi corrigido sozinho fica guardado (rótulo + id) com a versão; a rodada seguinte sem lote limpa", async () => {
    mockRun.mockResolvedValue([autoFix, warnOnly]);
    const r = await review();
    expect(r.applied).toEqual([{ label: "Parada do dia 1 atualizada.", id: autoFix.id }]);
    expect(r.appliedVersion).toBe(1);
    let saved = (await store.get(ID))!.review!;
    expect(saved.applied).toEqual([{ label: "Parada do dia 1 atualizada.", id: autoFix.id }]);
    expect(saved.appliedVersion).toBe(1);

    mockRun.mockResolvedValue([warnOnly]);
    const again = await review();
    expect(again.applied).toEqual([]);
    expect(again.appliedVersion).toBeNull();
    saved = (await store.get(ID))!.review!;
    expect(saved.applied).toEqual([]);
    expect(saved.appliedVersion).toBeUndefined();
  });

  it("I9: achado já corrigido sozinho não é aplicado de novo (vira ask com a correção); autoApplied guarda o id", async () => {
    mockRun.mockResolvedValue([autoFix]);
    await review();
    expect((await store.get(ID))?.review?.autoApplied).toEqual([autoFix.id]);
    // a pessoa desfez; a próxima revisão traz o mesmo achado
    mockRun.mockResolvedValue([autoFix]);
    const r = await review();
    expect(r.applied).toEqual([]);
    expect(r.findings).toEqual([{ ...autoFix, action: "ask" }]);
    expect((await store.get(ID))?.version).toBe(1);
    expect((await store.get(ID))?.review?.autoApplied).toEqual([autoFix.id]);
  });

  it("I9: autoApplied guarda no máximo 200 (os mais recentes)", async () => {
    const seed = Array.from({ length: 200 }, (_, i) => `y${i}`);
    await updateTripMeta({ store, tripId: ID, patch: { review: { findings: [], at: "", dismissed: [], runs: { date: "", count: 0 }, autoApplied: seed } } });
    mockRun.mockResolvedValue([autoFix]);
    await review();
    const a = (await store.get(ID))!.review!.autoApplied!;
    expect(a).toHaveLength(200);
    expect(a[0]).toBe("y1");
    expect(a[199]).toBe(autoFix.id);
  });
});

describe("neutralizeStale (R8 I-1, m-2)", () => {
  it("com lote aplicado: refineDays com day e setHotel por índice viram warn; por nome e sem day ficam ask", async () => {
    const refineDay = mk({ message: "Refazer o dia 3.", day: 3, action: "ask", fix: [{ kind: "refineDays", day: 3, instruction: "Começar mais cedo." }] });
    const refineAll = mk({ message: "Refazer tudo.", day: 4, action: "ask", fix: [{ kind: "refineDays", instruction: "Menos museus." }] });
    const hotelIdx = mk({ message: "Outro hotel.", day: 5, action: "ask", fix: [{ kind: "setHotel", base: "porto", area: 0, stay: 1 }] });
    const hotelName = mk({ message: "Hotel com garagem.", day: 2, action: "ask", fix: [{ kind: "setHotel", base: "porto", area: "Ribeira", stay: "Hotel A" }] });
    mockRun.mockResolvedValue([autoFix, refineDay, refineAll, hotelIdx, hotelName]);
    const r = await review();
    const by = Object.fromEntries(r.findings.map((f) => [f.id, f]));
    expect(by[refineDay.id].action).toBe("warn");
    expect(by[refineDay.id].fix).toBeUndefined();
    expect(by[hotelIdx.id].action).toBe("warn");
    expect(by[refineAll.id].action).toBe("ask");
    expect(by[hotelName.id].action).toBe("ask");
    expect(by[hotelName.id].fix).toEqual(hotelName.fix);
  });

  it("tira só as opções por dia/posição; sobrando uma por base, segue ask; sem nada válido, warn", () => {
    const mixed = mk({
      message: "Dia 3 cheio.",
      day: 3,
      action: "ask",
      fix: [{ kind: "removeItem", day: 3, index: 0 }],
      options: [
        { label: "Tirar Sintra", ops: [{ kind: "removeItem", day: 3, index: 0 }] },
        { label: "Mais uma noite", ops: [{ kind: "setNights", base: "lisboa", nights: 4 }] },
      ],
    });
    const out = neutralizeStale(mixed, "pt");
    expect(out.action).toBe("ask");
    expect(out.fix).toBeUndefined();
    expect(out.options).toEqual([{ label: "Mais uma noite", ops: [{ kind: "setNights", base: "lisboa", nights: 4 }] }]);
    expect(out.message).toBe("Dia 3 cheio.");

    const onlyIndex = { ...mixed, options: [mixed.options![0]] };
    const gone = neutralizeStale(onlyIndex, "en");
    expect(gone.action).toBe("warn");
    expect(gone.fix).toBeUndefined();
    expect(gone.options).toBeUndefined();
    expect(gone.message).toBe("Dia 3 cheio. (review again to fix)");
  });
});

describe("M-c: texto do teto", () => {
  it("usa MAX_RUNS_PER_DAY (pt e en)", () => {
    expect(REVIEW_TEXT.pt.cap).toContain(`${MAX_RUNS_PER_DAY} vezes`);
    expect(REVIEW_TEXT.en.cap).toContain(`${MAX_RUNS_PER_DAY} times`);
  });
});

describe("reabrir um achado fechado", () => {
  it("ignorado e reaberto: volta aberto (o indicador do dia volta) e sai de dismissed; sem versão nova", async () => {
    mockRun.mockResolvedValue([warnOnly, mk({ message: "Museu fechado na segunda.", category: "openingDays", severity: "high" })]);
    await review();
    const high = storedFindings((await store.get(ID))!).find((f) => f.severity === "high")!;
    expect(countByDay(storedFindings((await store.get(ID))!)).get(1)).toBe(1);
    await dismissFinding({ store, tripId: ID, id: high.id });
    let trip = (await store.get(ID))!;
    // fechado continua guardado (para reabrir), mas não conta como aberto nem no indicador
    expect(storedFindings(trip).map((f) => f.id)).toEqual([warnOnly.id]);
    expect(closedFindings(trip).map((f) => f.id)).toEqual([high.id]);
    expect(countByDay(storedFindings(trip)).get(1)).toBeUndefined();
    const v = trip.version ?? 0;
    expect(await reopenFinding({ store, tripId: ID, id: high.id })).toEqual({ stored: true });
    trip = (await store.get(ID))!;
    expect(storedFindings(trip).map((f) => f.id).sort()).toEqual([warnOnly.id, high.id].sort());
    expect(closedFindings(trip)).toEqual([]);
    expect(countByDay(storedFindings(trip)).get(1)).toBe(1);
    expect(trip.review?.dismissed).toEqual([]);
    expect(trip.version ?? 0).toBe(v);
  });

  it("resolvido pela conversa e reaberto: sai de resolved e byChat; corrigido sozinho e reaberto: sai de autoApplied", async () => {
    await updateTripMeta({
      store,
      tripId: ID,
      patch: { review: { findings: [warnOnly], at: "x", dismissed: [], runs: { date: "", count: 0 }, autoApplied: ["auto1", "outro"] } },
    });
    await dismissFinding({ store, tripId: ID, id: warnOnly.id, resolved: true, answer: "Já  tenho\n passaporte «novo»" });
    let r = (await store.get(ID))!.review!;
    expect(r.resolved).toEqual([warnOnly.id]);
    expect(chatAnswers(r)).toEqual({ [warnOnly.id]: 'Já tenho passaporte "novo"' });
    await reopenFinding({ store, tripId: ID, id: warnOnly.id });
    r = (await store.get(ID))!.review!;
    expect(r.dismissed).toEqual([]);
    expect(r.resolved).toEqual([]);
    expect(r.byChat).toEqual([]);
    expect(chatAnswers(r)).toEqual({});
    // fora dos guardados (superado): só volta a poder ser apontado
    expect(await reopenFinding({ store, tripId: ID, id: "auto1" })).toEqual({ stored: false });
    expect((await store.get(ID))!.review!.autoApplied).toEqual(["outro"]);
  });

  it("reaberto deixa de ir em dismissed para a próxima revisão; a revisão nova não guarda os fechados", async () => {
    mockRun.mockResolvedValue([warnOnly]);
    await review();
    await dismissFinding({ store, tripId: ID, id: warnOnly.id });
    await reopenFinding({ store, tripId: ID, id: warnOnly.id });
    mockRun.mockResolvedValue([]);
    await review();
    expect(mockRun.mock.calls[1][0].dismissed).toEqual([]);
    const other = mk({ message: "Outro.", day: 2 });
    mockRun.mockResolvedValue([other]);
    await review();
    await dismissFinding({ store, tripId: ID, id: other.id });
    mockRun.mockResolvedValue([]);
    await review(new Date("2026-12-11T10:00:00.000Z"));
    expect(closedFindings((await store.get(ID))!)).toEqual([]);
  });

  it("dispensar pela tela depois de fechar pela conversa tira a resposta; byChat é parte de resolved", async () => {
    await dismissFinding({ store, tripId: ID, id: "a", resolved: true, answer: "sim" });
    await dismissFinding({ store, tripId: ID, id: "a" });
    const r = (await store.get(ID))!.review!;
    expect(r.byChat).toEqual([]);
    expect(ignoredIds(r)).toEqual(["a"]);
  });

  it("flattenAnswer: uma linha, sem controles, sem aspas angulares, até 200", () => {
    expect(flattenAnswer("  a\r\n\tb\u2028c\u0007 ")).toBe("a b c");
    expect(flattenAnswer("x".repeat(300))).toHaveLength(200);
    expect(flattenAnswer("«oi»")).toBe('"oi"');
  });
});
