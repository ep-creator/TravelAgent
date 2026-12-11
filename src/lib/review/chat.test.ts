import { describe, expect, it } from "vitest";
import { canReopen, cardPlacement, closedLabel, findingStatus, countByBase, countByDay, firstFindingAt, isReviewMessage, reviewChatMeta, reviewMessage } from "./chat";

const meta = { version: 2, ids: ["a", "b"], texts: ["Pergunta A", "Aviso B"] };

describe("reviewChatMeta", () => {
  it("lê a metadata.review válida e ignora o resto", () => {
    const m = reviewMessage("r1", "Revisei a viagem.", { ...meta, applied: ["Moveu X."] });
    expect(reviewChatMeta(m)).toEqual({ ...meta, applied: ["Moveu X."] });
    expect(isReviewMessage(m)).toBe(true);
    expect(m.role).toBe("assistant");
    expect(m.parts).toEqual([{ type: "text", text: "Revisei a viagem." }]);
  });
  it("recusa a estragada (sem versão, ids e textos desencontrados, tipos errados) e a linha de registro", () => {
    expect(reviewChatMeta({ metadata: { log: true } })).toBeNull();
    expect(reviewChatMeta({})).toBeNull();
    expect(reviewChatMeta({ metadata: { review: { ids: [], texts: [] } } })).toBeNull();
    expect(reviewChatMeta({ metadata: { review: { version: 1, ids: ["a"], texts: [] } } })).toBeNull();
    expect(reviewChatMeta({ metadata: { review: { version: 1, ids: [1], texts: ["x"] } } })).toBeNull();
    expect(reviewChatMeta({ metadata: { review: { version: 1, ids: [], texts: [], applied: "x" } } })).toBeNull();
    expect(reviewChatMeta({ metadata: { review: { version: -1, ids: [], texts: [] } } })).toBeNull();
  });
  it("applied vazio sai do resultado", () => {
    expect(reviewChatMeta({ metadata: { review: { ...meta, applied: [] } } })).toEqual(meta);
  });
});

describe("cardPlacement", () => {
  it("cada achado fica na última mensagem da revisão que o cita", () => {
    const msgs = [
      reviewMessage("r1", "", meta),
      { id: "u1", metadata: undefined },
      { id: "l1", metadata: { log: true } },
      reviewMessage("r2", "", { version: 3, ids: ["b", "c"], texts: ["B", "C"] }),
    ];
    expect([...cardPlacement(msgs)]).toEqual([
      ["a", "r1"],
      ["b", "r2"],
      ["c", "r2"],
    ]);
  });
});

describe("contagem por dia e por base", () => {
  const fs = [
    { id: "1", day: 2 },
    { id: "2", day: 2, baseId: "lis" },
    { id: "3", baseId: "lis" },
    { id: "4", baseId: "por" },
    { id: "5" },
  ];
  it("conta só os que têm dia / base", () => {
    expect([...countByDay(fs)]).toEqual([[2, 2]]);
    expect([...countByBase(fs)]).toEqual([
      ["lis", 2],
      ["por", 1],
    ]);
    expect(countByDay([]).size).toBe(0);
  });
  it("o cartão que o indicador abre é o primeiro achado do dia / da base", () => {
    expect(firstFindingAt(fs, { day: 2 })).toBe("1");
    expect(firstFindingAt(fs, { baseId: "lis" })).toBe("2");
    expect(firstFindingAt(fs, { day: 9 })).toBeUndefined();
  });
});

describe("findingStatus", () => {
  const o = { open: [{ id: "a" }], resolved: ["b"], ignored: ["c"] };
  it("aberto, resolvido, ignorado; o resto ficou fora da última revisão", () => {
    expect(findingStatus("a", o)).toBe("open");
    expect(findingStatus("b", o)).toBe("resolved");
    expect(findingStatus("c", o)).toBe("ignored");
    expect(findingStatus("d", o)).toBe("superseded");
  });
});

describe("reviewMessage corta nos tetos da leitura", () => {
  it("rótulo, mensagem e id longos são cortados e a mensagem continua válida", () => {
    const m = reviewMessage("r", "x", { version: 1, ids: ["i".repeat(200)], texts: ["t".repeat(900)], applied: ["l".repeat(500)] });
    const meta = reviewChatMeta(m)!;
    expect(meta).not.toBeNull();
    expect(meta.ids[0]).toHaveLength(120);
    expect(meta.texts[0]).toHaveLength(400);
    expect(meta.applied![0]).toHaveLength(300);
  });
});

describe("rótulo e reabrir dos achados fechados", () => {
  it("closedLabel: resolvido pela conversa (com a resposta), resolvido, ignorado, fora", () => {
    expect(closedLabel("resolved", "Tenho CNH")).toEqual({ kind: "resolvedByChat", answer: "Tenho CNH" });
    expect(closedLabel("resolved", "")).toEqual({ kind: "resolvedByChat", answer: "" });
    expect(closedLabel("resolved", undefined)).toEqual({ kind: "resolved" });
    expect(closedLabel("ignored", "x")).toEqual({ kind: "ignored" });
    expect(closedLabel("superseded", undefined)).toEqual({ kind: "superseded" });
  });

  it("canReopen: só resolvido e ignorado", () => {
    expect(canReopen("resolved")).toBe(true);
    expect(canReopen("ignored")).toBe(true);
    expect(canReopen("open")).toBe(false);
    expect(canReopen("superseded")).toBe(false);
    expect(canReopen(null)).toBe(false);
  });

  it("depois de reabrir, findingStatus volta a open e o indicador conta de novo", () => {
    const f = { id: "a", day: 2 };
    expect(findingStatus("a", { open: [], resolved: [], ignored: ["a"] })).toBe("ignored");
    expect(countByDay([]).get(2)).toBeUndefined();
    expect(findingStatus("a", { open: [f], resolved: [], ignored: [] })).toBe("open");
    expect(countByDay([f]).get(2)).toBe(1);
  });
});
