import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeOps, labelOf } from "./labels";

describe("describeOps (M-b)", () => {
  const names = (id: string) => ({ lisboa: "Lisboa", porto: "Porto" })[id];

  it("descreve a correção com os rótulos do motor, no idioma pedido", () => {
    expect(describeOps([{ kind: "moveToDay", fromDay: 3, index: 0, toDay: 4 }], "pt")).toBe("Parada movida para o dia 4.");
    expect(describeOps([{ kind: "moveToDay", fromDay: 3, index: 0, toDay: 4 }], "en")).toBe("Stop moved to day 4.");
    expect(describeOps([{ kind: "setCar", base: "lisboa", use: false }, { kind: "swapDays", dayA: 1, dayB: 2 }], "pt")).toBe(
      "Carro removido. Dias 1 e 2 trocados.",
    );
  });

  it("base pelo nome quando a tela o conhece; senão, o id", () => {
    expect(describeOps([{ kind: "setNights", base: "lisboa", nights: 2 }], "pt", names)).toBe("Lisboa: 2 noites.");
    expect(describeOps([{ kind: "setNights", base: "x9", nights: 1 }], "en", names)).toBe("x9: 1 night.");
  });

  it("labelOf é o mesmo rótulo que o motor grava", () => {
    expect(labelOf({ kind: "updateItem", day: 1, index: 0, patch: { slot: "afternoon" } }, "pt")).toBe("Parada do dia 1 atualizada.");
  });

  it("cheaper ainda não aplicado descreve o pedido, sem afirmar que baixou (P52)", () => {
    expect(describeOps([{ kind: "cheaper" }], "pt")).toBe("Tentar deixar o roteiro mais barato.");
    expect(describeOps([{ kind: "cheaper" }], "en")).toBe("Try to make the itinerary cheaper.");
  });

  it("fatos do viajante têm rótulo pt e en", () => {
    expect(labelOf({ kind: "addFact", text: "Passaporte italiano" }, "pt")).toBe("Fato anotado.");
    expect(labelOf({ kind: "addFact", text: "Italian passport" }, "en")).toBe("Fact noted.");
    expect(labelOf({ kind: "removeFact", id: "f1" }, "pt")).toBe("Fato removido.");
    expect(labelOf({ kind: "removeFact", id: "f1" }, "en")).toBe("Fact removed.");
  });

  it("os módulos que a tela importa (labels.ts, review/stale.ts) só importam tipos ou módulos sem servidor", () => {
    const root = join(__dirname, "..", "..");
    for (const file of [join(root, "trip", "engine", "labels.ts"), join(root, "review", "stale.ts")]) {
      const imports = readFileSync(file, "utf8").match(/^import .*$/gm) ?? [];
      for (const line of imports) {
        if (line.startsWith("import type ")) continue;
        expect(line).toMatch(/from "\.\.\/rules\/night-limits";$/);
      }
    }
  });
});
