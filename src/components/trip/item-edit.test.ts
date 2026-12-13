import { describe, expect, it } from "vitest";
import type { Item } from "@/lib/trip/schema";
import { clashes, draftOf, locateItem, patchOf } from "./item-edit";

const item = (title: string, over: Partial<Item> = {}): Item => ({ slot: "morning", placeId: null, title, note: "", walkMinFromPrev: null, ...over });
const place = (id: string, over: Partial<Item> = {}) => item(id, { placeId: id, ...over });
const [a, b, c] = [place("a"), place("b"), place("c")];
const free = item("Tempo livre");

describe("locateItem", () => {
  it.each<[string, Item[], number, Item[], number | undefined]>([
    ["nada mudou", [a, b, c], 1, [a, b, c], 1],
    ["mudou de posição", [a, b, c], 0, [b, c, a], 2],
    ["outra entrou antes", [a, b], 1, [c, a, b], 2],
    ["o lugar continua, com outro título", [a, b], 0, [b, place("a", { title: "Outro nome" })], 1],
    ["sem lugar e com outro título, no mesmo ponto", [a, free], 1, [a, item("Descanso")], 1],
    ["sem lugar, com outro título e o dia mudou: não arrisca", [a, free, b], 1, [item("Descanso"), b], undefined],
    ["trocada por outro lugar", [a, b], 1, [a, c], undefined],
    ["removida", [a, b, c], 1, [a, c], undefined],
    ["o dia ficou vazio", [a], 0, [], undefined],
    ["duas iguais e o dia não mudou", [free, a, free], 2, [free, a, free], 2],
    ["duas iguais e uma saiu: não arrisca", [free, a, free], 2, [a, free], undefined],
    ["a outra aba pôs uma igual: não arrisca", [free, a], 0, [a, free, free], undefined],
  ])("%s", (_, before, index, now, at) => {
    expect(locateItem(before, index, now)).toBe(at);
  });
});

describe("clashes", () => {
  const before = item("Mirante", { note: "Cedo", tip: "Água" });
  it("só o que a pessoa mudou e lá virou outra coisa", () => {
    const now = { ...before, title: "Mirante novo", note: "Tarde", tip: undefined };
    expect(clashes({ title: "Meu mirante", tip: "Casaco" }, before, now)).toEqual(["title", "tip"]);
  });
  it("não há choque quando o valor de lá já é o digitado (a resposta se perdeu, mas gravou)", () => {
    expect(clashes({ title: " Meu mirante " }, before, { ...before, title: "Meu mirante" })).toEqual([]);
  });
});

describe("patchOf", () => {
  const draft = draftOf(item("Mirante"));
  it("limpa os espaços e manda null no que ficou vazio", () => {
    expect(patchOf({ ...draft, title: " Mirante ", note: " a ", tip: " " })).toEqual({ title: "Mirante", note: "a", tip: null, slot: "morning", time: null, durationMin: null });
  });
  it.each([["4", null], ["5", 5], ["90.4", 90], ["720", 720], ["721", null], ["x", null]])("duração %s vira %s", (duration, min) => {
    expect(patchOf({ ...draft, duration }).durationMin).toBe(min);
  });
  it.each([["09:30", "09:30"], ["9:30", null]])("horário %s vira %s", (time, out) => {
    expect(patchOf({ ...draft, time }).time).toBe(out);
  });
});
