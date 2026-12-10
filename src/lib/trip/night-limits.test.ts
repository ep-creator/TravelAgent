import { describe, expect, it } from "vitest";
import { nightLimits, nightShifts, nightShiftsText } from "./night-limits";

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

describe("nightShifts", () => {
  const n = (id: string, nights: number) => ({ id, name: id.toUpperCase(), nights });

  it("diz quais outras bases pagaram ou receberam a noite, na ordem do esqueleto novo (M8)", () => {
    expect(nightShifts([n("a", 3), n("b", 2), n("c", 2)], [n("a", 4), n("b", 2), n("c", 1)], "a")).toEqual([{ name: "C", nights: 1 }]);
    expect(nightShifts([n("a", 3), n("b", 2), n("c", 2)], [n("a", 1), n("b", 3), n("c", 3)], "a")).toEqual([
      { name: "B", nights: 3 },
      { name: "C", nights: 3 },
    ]);
  });

  it("a própria base, bases novas e as que não mudaram ficam de fora", () => {
    expect(nightShifts([n("a", 3), n("b", 2)], [n("a", 3), n("b", 2)], "a")).toEqual([]);
    expect(nightShifts([n("a", 3)], [n("a", 2), n("z", 1)], "a")).toEqual([]);
  });

  it("texto: entre parênteses depois das noites; sem outras, vazio", () => {
    expect(nightShiftsText([{ name: "Lisboa", nights: 2 }])).toBe(" (Lisboa: 2)");
    expect(nightShiftsText([{ name: "Lisboa", nights: 2 }, { name: "Sintra", nights: 1 }])).toBe(" (Lisboa: 2, Sintra: 1)");
    expect(nightShiftsText([])).toBe("");
    expect(nightShiftsText()).toBe("");
  });
});
