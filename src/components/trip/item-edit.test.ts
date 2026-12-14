import { describe, expect, it } from "vitest";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { applyTripEdit } from "@/lib/trip/edit";
import type { Item } from "@/lib/trip/schema";
import { clashes, draftOf, invalidFields, locateItem, moveOps, patchOf, textChanged } from "./item-edit";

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
  it.each([["5", 5], ["90.4", 90], ["90,4", 90], ["720", 720], ["", null]])("duração %j vira %s", (duration, min) => {
    expect(patchOf({ ...draft, duration }).durationMin).toBe(min);
  });
  it.each([["09:30", "09:30"], ["", null]])("horário %j vira %s", (time, out) => {
    expect(patchOf({ ...draft, time }).time).toBe(out);
  });
  it("um valor antigo fora da faixa não é apagado: fica de fora e o gravado continua", () => {
    const patch = patchOf({ ...draft, time: "99:99", duration: "800" });
    expect(patch).not.toHaveProperty("time");
    expect(patch).not.toHaveProperty("durationMin");
  });
});

describe("invalidFields", () => {
  it.each(["3", "4.9", "721", "abc", "-10", "1e2", "0x10", "1h30"])("duração %s não serve", (duration) => {
    expect(invalidFields({ duration })).toEqual(["duration"]);
  });
  it.each(["9:30", "24:00", "12:60", "abc"])("horário %s não serve", (time) => {
    expect(invalidFields({ time })).toEqual(["time"]);
  });
  it.each(["", " ", "5", "720", " 90 ", "90,5"])("duração %j serve", (duration) => {
    expect(invalidFields({ duration })).toEqual([]);
  });
  it.each(["", "00:00", "23:59"])("horário %j serve", (time) => {
    expect(invalidFields({ time })).toEqual([]);
  });
  it("os dois, na ordem da tela; o que a pessoa não tocou não conta", () => {
    expect(invalidFields({ duration: "3", time: "9:30" })).toEqual(["time", "duration"]);
    expect(invalidFields({ title: "Mirante" })).toEqual([]);
  });
});

describe("textChanged", () => {
  const now = item("Mirante", { note: "Cedo", durationMin: 60 });
  it("o período não conta: ele vai junto com o dia", () => {
    expect(textChanged({ ...draftOf(now), slot: "evening" }, now)).toBe(false);
  });
  it("espaço sobrando não é mudança", () => {
    expect(textChanged({ ...draftOf(now), title: " Mirante " }, now)).toBe(false);
  });
  it.each([{ title: "Outro" }, { note: "" }, { tip: "Água" }, { time: "09:30" }, { duration: "" }])("%o é mudança", (change) => {
    expect(textChanged({ ...draftOf(now), ...change }, now)).toBe(true);
  });
});

describe("moveOps", () => {
  it("o texto e o dia chegam juntos ao outro dia, e nada mais muda", () => {
    const trip = lodgingTrip();
    const days = trip.days.map((d) => (d.n === 1 ? { ...d, items: [a, item("Mirante"), b] } : d.n === 3 ? { ...d, items: [] } : d));
    const patch = patchOf({ ...draftOf(item("Mirante")), title: "Pôr do sol", time: "18:00", slot: "evening" });
    const next = moveOps(1, 1, 3, "evening", patch).reduce((t, op) => applyTripEdit(t, op), { ...trip, days });
    expect(next.days[0].items.map((i) => i.title)).toEqual(["a", "b"]);
    expect(next.days[2].items).toMatchObject([{ title: "Pôr do sol", time: "18:00", slot: "evening" }]);
  });
  it("sem texto novo, só o dia muda", () => {
    expect(moveOps(1, 2, 3, "lunch")).toEqual([{ kind: "moveToDay", fromDay: 1, index: 2, toDay: 3, slot: "lunch" }]);
  });
});
