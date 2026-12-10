import { describe, expect, it } from "vitest";
import type { ReviewFinding } from "./schema";
import { baseVersionFor, isStale, usesIndex } from "./stale";

const byIndex: Pick<ReviewFinding, "fix" | "options"> = { fix: [{ kind: "moveToDay", fromDay: 2, index: 0, toDay: 3 }] };
const byBase: Pick<ReviewFinding, "fix" | "options"> = { fix: [{ kind: "setCar", base: "lisboa", use: false }] };
const mixedOptions: Pick<ReviewFinding, "fix" | "options"> = {
  options: [
    { label: "a", ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] },
    { label: "b", ops: [{ kind: "removeItem", day: 2, index: 0 }] },
  ],
};

describe("isStale (I7)", () => {
  const same = { reviewVersion: 4, tripVersion: 4, appliedSince: false };

  it("na versão da revisão, nada aplicado desde então: nada fica para trás", () => {
    expect(isStale(byIndex, same)).toBe(false);
    expect(isStale(byBase, same)).toBe(false);
  });

  it("por dia/posição: fica para trás com a viagem em outra versão, sem versão conhecida ou depois de outra aplicação", () => {
    expect(isStale(byIndex, { ...same, tripVersion: 5 })).toBe(true);
    expect(isStale(byIndex, { ...same, reviewVersion: null })).toBe(true);
    expect(isStale(byIndex, { ...same, appliedSince: true })).toBe(true);
    expect(isStale(mixedOptions, { ...same, tripVersion: 5 })).toBe(true);
  });

  it("por base: nunca fica para trás por versão nem por outra aplicação", () => {
    expect(isStale(byBase, { ...same, tripVersion: 9 })).toBe(false);
    expect(isStale(byBase, { reviewVersion: null, tripVersion: 9, appliedSince: true })).toBe(false);
    expect(isStale({ fix: mixedOptions.options![0].ops }, { ...same, tripVersion: 9 })).toBe(false);
  });

  it("sem correção: nada a ficar para trás", () => {
    expect(isStale({}, { reviewVersion: null, tripVersion: 1, appliedSince: true })).toBe(false);
  });
});

describe("baseVersionFor", () => {
  it("por dia/posição vai com a versão da revisão; por base, com a de agora", () => {
    expect(baseVersionFor(byIndex.fix!, { reviewVersion: 3, tripVersion: 5 })).toBe(3);
    expect(baseVersionFor(byBase.fix!, { reviewVersion: 3, tripVersion: 5 })).toBe(5);
    expect(baseVersionFor(byBase.fix!, { reviewVersion: null, tripVersion: 5 })).toBe(5);
    expect(usesIndex([{ kind: "addItem" }])).toBe(true);
    expect(usesIndex([{ kind: "addRule" }])).toBe(false);
  });
});
