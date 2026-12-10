import { describe, expect, it } from "vitest";
import { turnEffect } from "./turn";

const tool = (name: string, output: unknown, state = "output-available") => ({ type: `tool-${name}`, toolCallId: `${name}-1`, state, input: {}, output });
const msg = (parts: unknown[]) => ({ id: "m", role: "assistant" as const, parts });

describe("turnEffect", () => {
  it("só texto ou consultas → nada a recarregar", () => {
    expect(turnEffect(msg([{ type: "text", text: "oi" }, tool("searchHotels", { ok: true, stays: [] })]))).toEqual({ reload: false, last: null, labels: [] });
    expect(turnEffect(undefined)).toEqual({ reload: false, last: null, labels: [] });
  });

  it("applyTripOps ok → recarrega e oferece desfazer com os rótulos das mudanças", () => {
    const out = turnEffect(msg([tool("applyTripOps", { ok: true, version: 4, changes: [{ kind: "pinHotel", label: "Hotel escolhido: X." }], findings: [] })]));
    expect(out).toEqual({ reload: true, last: "change", labels: ["Hotel escolhido: X."] });
  });

  it("applyTripOps com falha comum → nada muda", () => {
    expect(turnEffect(msg([tool("applyTripOps", { ok: false, error: "não deu" })]))).toEqual({ reload: false, last: null, labels: [] });
  });

  it("conflito em qualquer ferramenta → caminho do conflito, com a mensagem", () => {
    const out = turnEffect(
      msg([tool("applyTripOps", { ok: true, version: 4, changes: [{ kind: "renameTrip", label: "R." }], findings: [] }), tool("undoLastChange", { ok: false, conflict: true, error: "Mudou em outra aba." })]),
    );
    expect(out.conflict).toBe("Mudou em outra aba.");
  });

  it("undoLastChange ok → recarrega, sem oferecer outro desfazer", () => {
    expect(turnEffect(msg([tool("undoLastChange", { ok: true, undone: "Hotel trocado.", version: 5, findings: [] })]))).toEqual({ reload: true, last: "undo", labels: [] });
  });

  it("vale a última: mudança e depois desfazer → desfeito; desfazer e depois mudança → mudança", () => {
    const change = tool("applyTripOps", { ok: true, version: 4, changes: [{ kind: "renameTrip", label: "Viagem renomeada." }], findings: [] });
    const undo = tool("undoLastChange", { ok: true, undone: "x", version: 5, findings: [] });
    expect(turnEffect(msg([change, undo])).last).toBe("undo");
    expect(turnEffect(msg([undo, change]))).toEqual({ reload: true, last: "change", labels: ["Viagem renomeada."] });
  });

  it("updateTravelerProfile: com mudanças é mudança; sem nada novo só recarrega", () => {
    const changed = tool("updateTravelerProfile", { ok: true, profile: {}, missing: [], changes: [{ kind: "setProfile", label: "Perfil atualizado." }], findings: [] });
    expect(turnEffect(msg([changed]))).toEqual({ reload: true, last: "change", labels: ["Perfil atualizado."] });
    const same = tool("updateTravelerProfile", { ok: true, profile: {}, missing: [] });
    expect(turnEffect(msg([same]))).toEqual({ reload: true, last: null, labels: [] });
  });

  it("ferramenta sem resultado (cortada pelo Parar) não conta", () => {
    expect(turnEffect(msg([tool("applyTripOps", undefined, "input-available")]))).toEqual({ reload: false, last: null, labels: [] });
  });
});

describe("turnEffect com a resposta cortada", () => {
  const pending = (name: string) => ({ type: `tool-${name}`, toolCallId: "t", state: "input-available", input: {} });
  it("ferramenta de escrita começada e sem resultado: recarrega, sem oferecer desfazer", () => {
    for (const name of ["applyTripOps", "undoLastChange", "updateTravelerProfile"]) {
      expect(turnEffect({ parts: [pending(name)] }, { aborted: true })).toEqual({ reload: true, last: null, labels: [] });
    }
  });
  it("cortada sem escrita pendente (ou ferramenta de consulta pendente): não recarrega", () => {
    expect(turnEffect({ parts: [{ type: "text", text: "oi" }] }, { aborted: true }).reload).toBe(false);
    expect(turnEffect({ parts: [pending("searchPlaces")] }, { aborted: true }).reload).toBe(false);
  });
  it("sem corte, a pendente não conta", () => {
    expect(turnEffect({ parts: [pending("applyTripOps")] }).reload).toBe(false);
  });
});
