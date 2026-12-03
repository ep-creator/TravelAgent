import { describe, expect, it } from "vitest";
import { FrameError, FramePlanSchema, fixFramePlan, type FixedPlan, type FramePlan } from "./rules";

const japan = { name: "Japão", country: "Japão", latitude: 36.2, longitude: 138.25, kind: "country" as const };

const base = (name: string, latitude: number, longitude: number, nights: number) => ({
  name,
  latitude,
  longitude,
  nights,
  why: `Por que ${name}`,
  anchors: ["A", "B"],
  dayTrips: [],
  areas: [
    { name: `${name} Centro`, latitude, longitude, why: "central" },
    { name: `${name} Norte`, latitude: latitude + 0.01, longitude, why: "calmo" },
  ],
});

const plan = (over: Partial<FramePlan> = {}): FramePlan => ({
  bases: [base("Tóquio", 35.68, 139.76, 4), base("Hakone", 35.23, 139.1, 4), base("Kyoto", 35.01, 135.77, 5)],
  legs: [
    { from: "Recife", to: "Tóquio", mode: "flight", why: "voo", costPerPerson: { low: 0, high: 0 } },
    { from: "Tóquio", to: "Hakone", mode: "car", why: "estrada", costPerPerson: { low: 50, high: 80 } },
    { from: "Hakone", to: "Kyoto", mode: "train", why: "shinkansen", costPerPerson: { low: 300, high: 400 } },
    { from: "Kyoto", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 0, high: 0 } },
  ],
  car: [
    { base: "Tóquio", use: false, why: "metrô resolve" },
    { base: "Hakone", use: true, why: "montanha" },
    { base: "Kyoto", use: false, why: "ônibus" },
  ],
  iata: { from: "REC", to: "NRT,HND" },
  estimates: {
    flightPerPerson: { low: 6000, high: 9000 },
    nightly: { low: 500, high: 800 },
    foodPerDayPerPerson: { low: 150, high: 250 },
    localTransportPerDayPerPerson: { low: 40, high: 80 },
    carPerDay: { low: 300, high: 450 },
  },
  ...over,
});

const ctx = { days: 10, destination: japan, kind: "country" as const, pacing: "balanced" as const, driving: "yes" as const };
const nights = (p: FixedPlan) => p.bases.map((b) => b.nights);

describe("FramePlanSchema", () => {
  it("aceita o plano de exemplo", () => expect(FramePlanSchema.safeParse(plan()).success).toBe(true));
});

describe("fixFramePlan", () => {
  it("soma 13 para 10 dias: a última base fica com 9 − (soma das outras), mínimo 1", () => {
    const { plan: p } = fixFramePlan(plan({ bases: [base("Tóquio", 35.68, 139.76, 4), base("Hakone", 35.23, 139.1, 2), base("Kyoto", 35.01, 135.77, 7)] }), ctx);
    expect(nights(p)).toEqual([4, 2, 3]);
    const { plan: q } = fixFramePlan(plan(), ctx); // 4 + 4 + 5: a última cai para o mínimo 1
    expect(q.bases.at(-1)!.nights).toBe(1);
  });

  it("as outras bases cedem noites quando nem com a última em 1 a soma fecha", () => {
    const b = [base("Tóquio", 35.68, 139.76, 5), base("Hakone", 35.23, 139.1, 5), base("Kyoto", 35.01, 135.77, 3)];
    const { plan: p } = fixFramePlan(plan({ bases: b }), ctx);
    expect(nights(p)).toEqual([5, 3, 1]);
  });

  it("soma menor que dias − 1: a última base ganha as noites que faltam", () => {
    const { plan: p } = fixFramePlan(plan({ bases: [base("Tóquio", 35.68, 139.76, 2), base("Kyoto", 35.01, 135.77, 2)] }), ctx);
    expect(nights(p)).toEqual([2, 7]);
  });

  it("viagem de 2 dias com 2 bases fica com 1 base de 1 noite e avisa", () => {
    const { plan: p, warnings } = fixFramePlan(plan({ bases: [base("Tóquio", 35.68, 139.76, 1), base("Kyoto", 35.01, 135.77, 1)] }), { ...ctx, days: 2 });
    expect(p.bases.map((b) => [b.name, b.nights])).toEqual([["Tóquio", 1]]);
    expect(warnings.join(" ")).toContain("Kyoto");
  });

  it("base a 6.000 km de um destino country é descartada, com aviso", () => {
    const { plan: p, warnings } = fixFramePlan(plan({ bases: [base("Tóquio", 35.68, 139.76, 5), base("Paris", 48.85, 2.35, 4)] }), ctx);
    expect(p.bases.map((b) => b.name)).toEqual(["Tóquio"]);
    expect(p.bases[0].nights).toBe(9);
    expect(warnings.join(" ")).toContain("Paris");
    // a volta não herda o trecho de Tóquio para Hakone: sai de Tóquio direto para a origem, de avião
    expect(p.legs.map((l) => `${l.from}>${l.to}:${l.mode}`)).toEqual(["Recife>Tóquio:flight", "Tóquio>Recife:flight"]);
    expect(p.legs.every((l) => l.costPerPerson === undefined)).toBe(true);
  });

  it("nenhuma base perto do destino: FrameError", () => {
    expect(() => fixFramePlan(plan({ bases: [base("Paris", 48.85, 2.35, 9)] }), ctx)).toThrow(FrameError);
  });

  it('driving "no": nenhum carro e trecho de carro vira ônibus', () => {
    const { plan: p } = fixFramePlan(plan(), { ...ctx, driving: "no" });
    expect(p.car.every((c) => !c.use)).toBe(true);
    expect(p.legs.some((l) => l.mode === "car")).toBe(false);
    expect(p.legs.find((l) => l.from === "Tóquio")?.mode).toBe("bus");
  });

  it('driving "yes" mantém o carro por base', () => {
    const { plan: p } = fixFramePlan(plan(), ctx);
    expect(p.car.find((c) => c.base === "Hakone")?.use).toBe(true);
  });

  it('iata.from "Recife" vira "" (o voo vai para a reserva); lista de códigos fica', () => {
    const { plan: p } = fixFramePlan(plan({ iata: { from: "Recife", to: "NRT,HND" } }), ctx);
    expect(p.iata).toEqual({ from: "", to: "NRT,HND" });
  });

  it("trechos acompanham as bases que ficaram: origem → bases → origem", () => {
    const { plan: p } = fixFramePlan(plan({ bases: [base("Tóquio", 35.68, 139.76, 5), base("Paris", 48.85, 2.35, 2), base("Kyoto", 35.01, 135.77, 2)] }), ctx);
    expect(p.legs.map((l) => `${l.from}>${l.to}`)).toEqual(["Recife>Tóquio", "Tóquio>Kyoto", "Kyoto>Recife"]);
  });

  it("ritmo tranquilo: avisa (sem corrigir) base com 1 noite", () => {
    const b = [base("Tóquio", 35.68, 139.76, 1), base("Kyoto", 35.01, 135.77, 8)];
    const { plan: p, warnings } = fixFramePlan(plan({ bases: b }), { ...ctx, pacing: "slow" });
    expect(nights(p)).toEqual([1, 8]);
    expect(warnings.some((w) => w.includes("Tóquio") && w.includes("2 noites"))).toBe(true);
  });

  it("criança menor de 6: avisa base com 2 noites, aceita parada de 1 noite", () => {
    const b = [base("Tóquio", 35.68, 139.76, 2), base("Hakone", 35.23, 139.1, 1), base("Kyoto", 35.01, 135.77, 6)];
    const { warnings } = fixFramePlan(plan({ bases: b }), { ...ctx, youngestChild: 4 });
    expect(warnings.some((w) => w.includes("Tóquio") && w.includes("3 noites"))).toBe(true);
    expect(warnings.some((w) => w.includes("Hakone"))).toBe(false);
  });

  it("voo entre bases mantém o custo; só os voos da ida e da volta ficam sem", () => {
    const b = [base("Tóquio", 35.68, 139.76, 3), base("Hakone", 35.23, 139.1, 2), base("Sapporo", 43.06, 141.35, 4)];
    const legs: FramePlan["legs"] = [
      { from: "Recife", to: "Tóquio", mode: "flight", why: "ida", costPerPerson: { low: 1, high: 2 } },
      { from: "Tóquio", to: "Hakone", mode: "train", why: "trem", costPerPerson: { low: 50, high: 80 } },
      { from: "Hakone", to: "Sapporo", mode: "flight", why: "voo doméstico", costPerPerson: { low: 900, high: 1200 } },
      { from: "Sapporo", to: "Recife", mode: "flight", why: "volta", costPerPerson: { low: 1, high: 2 } },
    ];
    const { plan: p } = fixFramePlan(plan({ bases: b, legs }), ctx);
    expect(p.legs.map((l) => l.costPerPerson)).toEqual([undefined, { low: 50, high: 80 }, { low: 900, high: 1200 }, undefined]);
  });

  it("a volta só aceita trecho para a origem ou de avião; sem isso, avião", () => {
    const b = [base("Tóquio", 35.68, 139.76, 5), base("Kyoto", 35.01, 135.77, 4)];
    const legs: FramePlan["legs"] = [
      { from: "Recife", to: "Tóquio", mode: "flight", why: "ida", costPerPerson: { low: 0, high: 0 } },
      { from: "Kyoto", to: "Osaka", mode: "train", why: "para o aeroporto", costPerPerson: { low: 30, high: 40 } },
      { from: "Tóquio", to: "Kyoto", mode: "train", why: "trem", costPerPerson: { low: 300, high: 400 } },
    ];
    const { plan: p } = fixFramePlan(plan({ bases: b, legs }), ctx);
    expect(p.legs.at(-1)).toEqual({ from: "Kyoto", to: "Recife", mode: "flight", why: "" });
  });

  it("trecho do meio sem par vira ônibus, com aviso", () => {
    const b = [base("Tóquio", 35.68, 139.76, 5), base("Kyoto", 35.01, 135.77, 4)];
    const { plan: p, warnings } = fixFramePlan(plan({ bases: b, legs: [] }), { ...ctx, origin: "Recife" });
    expect(p.legs[1]).toMatchObject({ from: "Tóquio", to: "Kyoto", mode: "bus" });
    expect(warnings).toContain("Não sei como ir de Tóquio a Kyoto; deixei ônibus como estimativa.");
  });

  it("no máximo min(6, dias − 1) bases: o excedente sai com aviso", () => {
    const many = Array.from({ length: 8 }, (_, i) => base(`Cidade ${i + 1}`, 35 + i * 0.1, 139, 1));
    const { plan: p, warnings } = fixFramePlan(plan({ bases: many }), { ...ctx, days: 14 });
    expect(p.bases).toHaveLength(6);
    expect(warnings.join(" ")).toContain("Cidade 7");
    expect(p.bases.reduce((n, x) => n + x.nights, 0)).toBe(13);
  });
});
