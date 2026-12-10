import { describe, expect, it } from "vitest";
import { FRAME_REQUIRED, FRAME_REQUIRED_HINT, frameRequired, NOTHING_TO_BUILD } from "./body";

describe("textos da tela de montagem", () => {
  it("sem perfil: não lista os campos antigos, fala de tudo o que a agente pergunta", () => {
    expect(NOTHING_TO_BUILD).toContain("tudo o que a agente pergunta");
    expect(NOTHING_TO_BUILD).toContain("“Montar roteiro”");
  });

  it("400 de FRAME_REQUIRED: volte à conversa (ou comece uma nova) e aprove o esqueleto", () => {
    expect(FRAME_REQUIRED_HINT).toContain("Volte à conversa (ou comece uma nova) e aprove o esqueleto");
  });
});

describe("frameRequired", () => {
  it("português igual à constante; inglês traduzido", () => {
    expect(frameRequired("pt")).toBe(FRAME_REQUIRED);
    expect(frameRequired("en")).toBe("Approve the trip outline first.");
  });
});
