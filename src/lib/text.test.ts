import { describe, expect, it } from "vitest";
import { fold, same, stripAccents } from "./text";

describe("stripAccents", () => {
  it("tira só o acento: caixa, espaços e hífens ficam", () => {
    expect(stripAccents(" São  João-del-Rei ")).toBe(" Sao  Joao-del-Rei ");
    expect(stripAccents("ZÜRICH")).toBe("ZURICH");
    expect(stripAccents("")).toBe("");
  });

  it("acento já separado da letra também sai", () => {
    expect(stripAccents("Sa\u0303o")).toBe("Sao");
  });
});

describe("fold", () => {
  it("corta as pontas e baixa a caixa, mas mantém hífen e espaço do meio", () => {
    expect(fold("  Saas-Fée ")).toBe("saas-fee");
    expect(fold("Foz  do Iguaçu")).toBe("foz  do iguacu");
    expect(fold("   ")).toBe("");
  });
});

describe("same", () => {
  it("compara sem acento, caixa nem espaço nas pontas", () => {
    expect(same("Tóquio", " toquio ")).toBe(true);
    expect(same("Saas-Fee", "Saas Fee")).toBe(false);
  });
});
