import { describe, expect, it } from "vitest";
import type { TripOp } from "@/lib/trip/engine/ops";
import type { ReviewFinding } from "./schema";
import { baseVersionFor, isStale, opUsesIndex, usesIndex } from "./stale";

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

describe("opUsesIndex (R8 I-1): alvo por dia ou posição fora de INDEX_OPS", () => {
  const fx = (...ops: TripOp[]) => ({ fix: ops });
  const drift = { reviewVersion: 4, tripVersion: 5, appliedSince: false };

  it("refineDays com day é por dia (fica para trás); sem day, não", () => {
    expect(opUsesIndex({ kind: "refineDays", day: 2, instruction: "x" } as never)).toBe(true);
    expect(opUsesIndex({ kind: "refineDays", instruction: "x" } as never)).toBe(false);
    expect(isStale(fx({ kind: "refineDays", day: 2, instruction: "Começar cedo." }), drift)).toBe(true);
    expect(isStale(fx({ kind: "refineDays", instruction: "Começar cedo." }), drift)).toBe(false);
  });

  it("setHotel/setArea com bairro ou hotel por índice são por posição; por nome, não", () => {
    expect(isStale(fx({ kind: "setHotel", base: "lisboa", area: 0, stay: "Hotel A" }), drift)).toBe(true);
    expect(isStale(fx({ kind: "setHotel", base: "lisboa", area: "Alfama", stay: 1 }), drift)).toBe(true);
    expect(isStale(fx({ kind: "setArea", base: "lisboa", area: 2 }), drift)).toBe(true);
    expect(isStale(fx({ kind: "setHotel", base: "lisboa", area: "Alfama", stay: "Hotel A" }), drift)).toBe(false);
    expect(isStale(fx({ kind: "setArea", base: "lisboa", area: "Alfama" }), drift)).toBe(false);
    expect(baseVersionFor([{ kind: "setArea", base: "lisboa", area: 2 }] as never, { reviewVersion: 4, tripVersion: 5 })).toBe(4);
  });
});
