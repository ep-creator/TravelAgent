import { describe, expect, it } from "vitest";
import { nightLimits } from "./night-limits";

const b = (id: string, nights: number) => ({ id, nights });

describe("nightLimits", () => {
  it("base única: a duração da viagem é fixa, nada muda", () => {
    expect(nightLimits([b("a", 5)], "a")).toEqual({ less: false, more: false });
  });

  it("uma noite: não desce; com outra base acima de 1, sobe", () => {
    expect(nightLimits([b("a", 1), b("b", 4)], "a")).toEqual({ less: false, more: true });
  });

  it("as outras bases todas em 1: não sobe (não há de onde tirar a noite)", () => {
    expect(nightLimits([b("a", 3), b("b", 1), b("c", 1)], "a")).toEqual({ less: true, more: false });
  });

  it("com folga nas outras: sobe e desce", () => {
    expect(nightLimits([b("a", 3), b("b", 1), b("c", 2)], "a")).toEqual({ less: true, more: true });
  });

  it("13 noites é o teto da operação", () => {
    expect(nightLimits([b("a", 13), b("b", 5)], "a")).toEqual({ less: true, more: false });
  });

  it("base desconhecida: nada", () => {
    expect(nightLimits([b("a", 3), b("b", 3)], "x")).toEqual({ less: false, more: false });
  });
});
