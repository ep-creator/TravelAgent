import { describe, expect, it } from "vitest";
import { emptyProfile, type TravelerProfile } from "@/lib/profile";
import type { TripFrame } from "@/lib/frame/schema";
import { effectiveRules, parkingNeed, RuleInputSchema, ruleText, rulesForBase, TravelerRuleSchema, type TravelerRule } from "./traveler-rules";

const frameWith = (bases: { id: string; name: string; use: boolean }[]) =>
  ({
    bases: bases.map((b) => ({ id: b.id, name: b.name })),
    car: { perBase: Object.fromEntries(bases.map((b) => [b.id, { use: b.use, why: "" }])) },
  }) as unknown as TripFrame;

const withRules = (rules: TravelerRule[], extra: Partial<TravelerProfile> = {}): TravelerProfile => ({
  ...emptyProfile(),
  rules,
  ...extra,
});
const parkingRule = (over: Partial<TravelerRule> = {}): TravelerRule => ({
  id: "r1",
  source: "chat",
  text: "só hotel com garagem",
  kind: "lodgingParking",
  parking: "onsite",
  ...over,
});

describe("effectiveRules", () => {
  it("café obrigatório vira regra automática", () => {
    const p: TravelerProfile = { ...emptyProfile(), lodging: { type: "hotel", breakfast: "required" } };
    expect(effectiveRules(p)).toContainEqual(expect.objectContaining({ id: "auto-breakfast", kind: "breakfast", auto: true }));
  });

  it("regra explícita de café suprime a automática", () => {
    const p = withRules([{ id: "r1", source: "chat", text: "café", kind: "breakfast" }], { lodging: { type: "hotel", breakfast: "required" } });
    expect(effectiveRules(p).some((r) => r.id === "auto-breakfast")).toBe(false);
  });

  it("base com carro vira regra automática de estacionamento por perto, e rulesOff a desliga", () => {
    const frame = frameWith([{ id: "lugano", name: "Lugano", use: true }]);
    expect(effectiveRules(emptyProfile(), frame)).toContainEqual(
      expect.objectContaining({ kind: "lodgingParking", parking: "nearby", baseName: "Lugano", auto: true }),
    );
    const off = { ...emptyProfile(), rulesOff: ["auto-parking-lugano"] };
    expect(effectiveRules(off, frame).some((r) => r.id === "auto-parking-lugano")).toBe(false);
  });

  it("regra explícita de estacionamento da viagem inteira suprime as automáticas", () => {
    const frame = frameWith([{ id: "lugano", name: "Lugano", use: true }]);
    const p = withRules([parkingRule()]);
    expect(effectiveRules(p, frame).some((r) => r.id.startsWith("auto-parking-"))).toBe(false);
  });

  it("regra presa a base inexistente não lança", () => {
    const frame = frameWith([{ id: "lugano", name: "Lugano", use: true }]);
    const p = withRules([parkingRule({ baseName: "Atlantis" })]);
    expect(() => effectiveRules(p, frame)).not.toThrow();
  });
});

describe("parkingNeed", () => {
  it("regra explícita da viagem vale para qualquer base, com ou sem carro", () => {
    const p = withRules([parkingRule()]);
    expect(parkingNeed(p, { id: "lugano", name: "Lugano" }, true)).toBe("onsite");
    expect(parkingNeed(p, { id: "como", name: "Como" }, false)).toBe("onsite");
  });

  it("onsite vence nearby", () => {
    const p = withRules([parkingRule({ id: "r1", parking: "nearby" }), parkingRule({ id: "r2", parking: "onsite", baseName: "Como" })]);
    expect(parkingNeed(p, { id: "como", name: "Como" }, false)).toBe("onsite");
    expect(parkingNeed(p, { id: "lugano", name: "Lugano" }, false)).toBe("nearby");
  });

  it("lodgingParking salva sem parking (dado antigo) conta como nearby, não some em silêncio", () => {
    const p = withRules([parkingRule({ parking: undefined })]);
    expect(parkingNeed(p, { id: "como", name: "Como" }, false)).toBe("nearby");
    // e continua suprimindo a automática sem deixar a base descoberta
    const frame = frameWith([{ id: "como", name: "Como", use: true }]);
    expect(effectiveRules(p, frame).some((r) => r.auto)).toBe(false);
    expect(parkingNeed(p, { id: "como", name: "Como" }, true)).toBe("nearby");
  });

  it("sem regra: carro pede nearby, sem carro nada, rulesOff desliga", () => {
    const base = { id: "lugano", name: "Lugano" };
    expect(parkingNeed(emptyProfile(), base, true)).toBe("nearby");
    expect(parkingNeed(emptyProfile(), base, false)).toBeUndefined();
    expect(parkingNeed({ ...emptyProfile(), rulesOff: ["auto-parking-lugano"] }, base, true)).toBeUndefined();
  });
});

describe("rulesForBase", () => {
  const rules = effectiveRules(withRules([parkingRule({ baseName: "Zermatt" }), parkingRule({ id: "r2", kind: "breakfast", parking: undefined })]));
  it("não inclui regra de outra base, mas inclui a da viagem", () => {
    expect(rulesForBase(rules, "Lugano").map((r) => r.id)).toEqual(["r2"]);
  });
  it("compara sem caixa nem espaço", () => {
    expect(rulesForBase(rules, "zermatt ").map((r) => r.id)).toEqual(["r1", "r2"]);
  });
});

describe("ruleText", () => {
  const frame = frameWith([{ id: "lugano", name: "Lugano", use: true }]);
  const auto = effectiveRules(emptyProfile(), frame)[0];
  it("texto da regra automática de estacionamento nos dois idiomas", () => {
    expect(ruleText(auto, "pt")).toMatch(/estacionamento/i);
    expect(ruleText(auto, "pt")).toContain("Lugano");
    expect(ruleText(auto, "en")).toMatch(/parking/i);
  });
  it("regra do viajante usa as palavras dele", () => {
    expect(ruleText({ ...parkingRule() }, "en")).toBe("só hotel com garagem");
  });
});

describe("RuleInputSchema", () => {
  it("lodgingParking exige parking", () => {
    expect(RuleInputSchema.safeParse({ text: "garagem", kind: "lodgingParking" }).success).toBe(false);
    expect(RuleInputSchema.safeParse({ text: "garagem", kind: "lodgingParking", parking: "onsite" }).success).toBe(true);
  });
  it("minNightsPerBase e maxTransferHours exigem value", () => {
    expect(RuleInputSchema.safeParse({ text: "2 noites", kind: "minNightsPerBase" }).success).toBe(false);
    expect(RuleInputSchema.safeParse({ text: "2 noites", kind: "minNightsPerBase", value: 2 }).success).toBe(true);
    expect(RuleInputSchema.safeParse({ text: "até 4 h", kind: "maxTransferHours" }).success).toBe(false);
    expect(RuleInputSchema.safeParse({ text: "até 4 h", kind: "maxTransferHours", value: 4 }).success).toBe(true);
  });
  it("as outras regras não pedem parking nem value", () => {
    expect(RuleInputSchema.safeParse({ text: "nada de trilha", kind: "free" }).success).toBe(true);
    expect(RuleInputSchema.safeParse({ text: "café", kind: "breakfast" }).success).toBe(true);
  });
  it("regra salva antes da checagem continua carregando (viagem antiga não quebra)", () => {
    expect(TravelerRuleSchema.safeParse({ id: "r1", source: "chat", text: "garagem", kind: "lodgingParking" }).success).toBe(true);
    expect(TravelerRuleSchema.safeParse({ id: "r2", source: "ui", text: "noites", kind: "minNightsPerBase" }).success).toBe(true);
  });
});
