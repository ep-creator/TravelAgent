import { describe, expect, it } from "vitest";
import { frameBudget, frameDays } from "./budget";
import type { TravelerProfile } from "@/lib/profile";
import { exampleFrame } from "./__fixtures__/frame";
import { frameSummary } from "./summary";

const profile = (budget?: { amount: number }) =>
  ({ inferred: [], budget }) as TravelerProfile;

const line = (b: ReturnType<typeof frameBudget>, key: string) =>
  b.lines.find((l) => l.key === key)!;

describe("frameBudget", () => {
  it("soma linha a linha, com café reduzindo a comida em 15%", () => {
    const f = exampleFrame();
    expect(frameDays(f)).toBe(6);
    const b = frameBudget(f, profile());
    expect(line(b, "flights").range).toEqual({ low: 10000, high: 10000 });
    expect(line(b, "legs").range).toEqual({ low: 400, high: 600 });
    expect(line(b, "lodging").range).toEqual({
      low: 500 * 3 + 380 * 2,
      high: 700 * 3 + 520 * 2,
    });
    expect(line(b, "food").range.low).toBeCloseTo(100 * 6 * 2 * 0.85);
    expect(line(b, "food").range.high).toBeCloseTo(150 * 6 * 2 * 0.85);
    expect(line(b, "transport").range).toEqual({ low: 240, high: 480 });
    expect(line(b, "car")).toBeUndefined();
    expect(line(b, "food").source).toBe("estimate");
    expect(line(b, "flights").label).toBe("Voo");
    expect(b.total.low).toBeCloseTo(10000 + 400 + 2260 + 1020 + 240);
    expect(b.vsBudget).toBeUndefined();
  });

  it("sem chosenStay usa a faixa do bairro, e sem nenhuma a estimativa", () => {
    const f = exampleFrame();
    f.bases[0].chosenStay = null;
    f.bases[0].areas[0].stays[0].nightly = { low: 300, high: 400 };
    f.bases[1].chosenStay = null;
    f.bases[1].areas[0].stays = [];
    const b = frameBudget(f, profile());
    expect(line(b, "lodging").range).toEqual({
      low: 300 * 3 + 400 * 2,
      high: 400 * 3 + 600 * 2,
    });
    expect(line(b, "food").range.low).toBe(100 * 6 * 2);
  });

  it("base com carro gera a linha car", () => {
    const f = exampleFrame();
    f.car.perBase.porto = { use: true, why: "serra" };
    expect(line(frameBudget(f, profile()), "car")).toMatchObject({
      label: "Carro",
      range: { low: 400, high: 600 },
      source: "estimate",
    });
  });

  it("vsBudget: over, within e under", () => {
    const f = exampleFrame();
    const total = frameBudget(f, profile()).total;
    const over = frameBudget(f, profile({ amount: total.low - 100 }));
    expect(over.vsBudget).toEqual({
      status: "over",
      diff: { low: 100, high: 100 },
    });
    expect(
      frameBudget(f, profile({ amount: (total.low + total.high) / 2 })).vsBudget
        ?.status,
    ).toBe("within");
    expect(
      frameBudget(f, profile({ amount: total.high + 50 })).vsBudget?.status,
    ).toBe("under");
  });

  it("chosen fora do intervalo cai na primeira opção", () => {
    const f = exampleFrame();
    f.flights.chosen = 5;
    const b = frameBudget(f, profile());
    expect(line(b, "flights").range).toEqual({ low: 10000, high: 10000 });
    expect(b.missing).toBeUndefined();
  });

  it("sem opções de voo: sem linha, missing e sem vsBudget", () => {
    const f = exampleFrame();
    f.flights.options = [];
    const b = frameBudget(f, profile({ amount: 5000 }));
    expect(line(b, "flights")).toBeUndefined();
    expect(b.missing).toEqual(["flights"]);
    expect(b.vsBudget).toBeUndefined();
  });

  it("café misto: só a base com café leva 0,85", () => {
    const f = exampleFrame();
    f.bases[1].areas[0].stays[0].breakfast = false;
    const b = frameBudget(f, profile());
    // Lisboa: 3 dias, Porto: 2 + 1 dia da volta
    expect(line(b, "food").range.low).toBe(
      Math.round(100 * 2 * (3 * 0.85 + 3)),
    );
    expect(line(b, "food").range.high).toBe(
      Math.round(150 * 2 * (3 * 0.85 + 3)),
    );
  });

  it("within com diff exato e limites low/high", () => {
    const f = exampleFrame();
    const { low, high } = frameBudget(f, profile()).total;
    expect(frameBudget(f, profile({ amount: low + 10 })).vsBudget).toEqual({
      status: "within",
      diff: { low: 10, high: high - low - 10 },
    });
    expect(frameBudget(f, profile({ amount: low })).vsBudget?.status).toBe(
      "within",
    );
    expect(frameBudget(f, profile({ amount: high })).vsBudget?.status).toBe(
      "within",
    );
  });

  it("USD é preservado e vsBudget compara direto", () => {
    const f = { ...exampleFrame(), currency: "USD" };
    const b = frameBudget(f, {
      ...profile({ amount: 1 }),
      budget: { amount: 1, currency: "USD" },
    });
    expect(f.currency).toBe("USD");
    expect(b.vsBudget?.status).toBe("over");
  });

  // o plano de exemplo é em reais
  it.each([
    { name: "\"US$\" gravado antes de a conta entender", currency: "US$" },
    { name: "moeda trocada depois de o plano existir", currency: "USD" },
    { name: "escrita que a conta não entende", currency: "kr." },
  ])("$name: sem comparação, e o total não muda", ({ currency }) => {
    const f = exampleFrame();
    for (const amount of [1, 9000, 1_000_000]) {
      const b = frameBudget(f, { inferred: [], budget: { amount, currency } });
      expect(b.vsBudget).toBeUndefined();
      expect(b.total).toEqual(frameBudget(f, profile()).total);
    }
  });

  it.each([
    { name: "\"US$\" com plano em dólar", plan: "USD", currency: "US$" },
    { name: "código em minúsculas", plan: "BRL", currency: "brl" },
    { name: "sem moeda dita, vale a do plano", plan: "USD", currency: undefined },
  ])("$name: compara", ({ plan, currency }) => {
    const f = { ...exampleFrame(), currency: plan };
    expect(frameBudget(f, { inferred: [], budget: { amount: 1, currency } }).vsBudget?.status).toBe("over");
  });

  it("o resumo para a IA não diz acima nem abaixo quando as moedas são diferentes", () => {
    const f = exampleFrame();
    const summary = (currency: string) => frameSummary(f, { inferred: [], budget: { amount: 9000, currency } });
    expect(summary("BRL")).toContain("Acima do orçamento");
    expect(summary("US$")).not.toMatch(/(Acima|Abaixo|Dentro) do orçamento/);
  });

  it("source misto vira estimate, uniforme é mantido", () => {
    const f = exampleFrame();
    expect(line(frameBudget(f, profile()), "lodging").source).toBe("google");
    f.bases[1].areas[0].stays[0].source = "osm";
    expect(line(frameBudget(f, profile()), "lodging").source).toBe("estimate");
  });

  it("arredonda cada ponta para inteiro", () => {
    const f = exampleFrame();
    f.estimates.foodPerDayPerPerson = { low: 33.33, high: 33.37 };
    const b = frameBudget(f, profile());
    for (const l of b.lines)
      expect(
        Number.isInteger(l.range.low) && Number.isInteger(l.range.high),
      ).toBe(true);
    expect(
      Number.isInteger(b.total.low) && Number.isInteger(b.total.high),
    ).toBe(true);
  });
});
