import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { dropIncompleteToolCalls, userTextsOf } from "./sanitize";

const msg = (role: "user" | "assistant", id: string, parts: unknown[]) => ({ id, role, parts }) as unknown as UIMessage;

describe("dropIncompleteToolCalls", () => {
  it("remove parte de ferramenta sem resultado e mantém as completas", () => {
    const out = dropIncompleteToolCalls([
      msg("assistant", "a", [
        { type: "text", text: "Vou buscar." },
        { type: "tool-searchPlaces", toolCallId: "1", state: "input-available", input: {} },
        { type: "tool-geocode", toolCallId: "2", state: "output-available", input: {}, output: {} },
        { type: "tool-getClimate", toolCallId: "3", state: "output-error", input: {}, errorText: "x" },
      ]),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].parts.map((p) => p.type)).toEqual(["text", "tool-geocode", "tool-getClimate"]);
  });

  it("remove também input-streaming", () => {
    const out = dropIncompleteToolCalls([
      msg("assistant", "a", [{ type: "text", text: "oi" }, { type: "tool-geocode", toolCallId: "1", state: "input-streaming" }]),
    ]);
    expect(out[0].parts).toHaveLength(1);
  });

  it("remove mensagem do assistente que só tinha a parte incompleta", () => {
    const out = dropIncompleteToolCalls([
      msg("user", "u", [{ type: "text", text: "oi" }]),
      msg("assistant", "a", [{ type: "tool-searchPlaces", toolCallId: "1", state: "input-available", input: {} }]),
    ]);
    expect(out.map((m) => m.id)).toEqual(["u"]);
  });

  it("não mexe nas mensagens do usuário", () => {
    const u = msg("user", "u", [{ type: "text", text: "oi" }]);
    expect(dropIncompleteToolCalls([u])).toEqual([u]);
  });
});

describe("userTextsOf", () => {
  it("só as falas do viajante: ignora a agente e as linhas de registro da tela", () => {
    const log = { ...msg("user", "l", [{ type: "text", text: "(Mudança feita na tela) Hotel trocado." }]), metadata: { log: true } } as UIMessage;
    const out = userTextsOf([
      msg("user", "u1", [{ type: "text", text: "quero praia" }]),
      msg("assistant", "a", [{ type: "text", text: "Certo." }]),
      log,
      msg("user", "u2", [{ type: "text", text: "e sossego" }]),
    ]);
    expect(out).toEqual(["quero praia", "e sossego"]);
  });
});
