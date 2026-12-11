import { describe, expect, it } from "vitest";
import { CHECKLIST } from "./checklist.text";
import type { Trip } from "@/lib/trip/schema";
import { autoBatch, enforcePolicy, findingId, FORBIDDEN_OPS } from "./policy";
import { REVIEW_CATEGORIES, type ReviewFinding } from "./schema";

const base = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  id: "x",
  category: "logistics",
  severity: "medium",
  action: "auto",
  message: "Mensagem",
  day: 2,
  ...over,
});

describe("enforcePolicy", () => {
  it("auto com setHotel vira ask", () => {
    const [f] = enforcePolicy([base({ fix: [{ kind: "setHotel", base: "a", area: 0, stay: 0 }] })], { dismissed: [] });
    expect(f.action).toBe("ask");
  });

  it("auto com updateItem que muda a nota vira ask; só slot/time continua auto", () => {
    const [a] = enforcePolicy([base({ fix: [{ kind: "updateItem", day: 1, index: 0, patch: { note: "x" } }] })], { dismissed: [] });
    expect(a.action).toBe("ask");
    const [b] = enforcePolicy([base({ fix: [{ kind: "updateItem", day: 1, index: 0, patch: { slot: "afternoon", time: "15:00" } }] })], { dismissed: [] });
    expect(b.action).toBe("auto");
  });

  it("auto com moveToDay continua auto", () => {
    const [f] = enforcePolicy([base({ fix: [{ kind: "moveToDay", fromDay: 1, index: 0, toDay: 2 }] })], { dismissed: [] });
    expect(f.action).toBe("auto");
  });

  it("ask sem correção vira warn", () => {
    const [f] = enforcePolicy([base({ action: "ask" })], { dismissed: [] });
    expect(f.action).toBe("warn");
  });

  it("achado dispensado some", () => {
    const f = base({ message: "Dispensado" });
    expect(enforcePolicy([f], { dismissed: [findingId(f)] })).toEqual([]);
  });

  it("genérico de car sem alvo some; de documents fica", () => {
    const out = enforcePolicy(
      [base({ category: "car", day: undefined, action: "warn" }), base({ category: "documents", day: undefined, action: "warn" })],
      { dismissed: [] },
    );
    expect(out.map((f) => f.category)).toEqual(["documents"]);
  });

  it("10 achados viram 8, por severidade", () => {
    const list = Array.from({ length: 10 }, (_, i) => base({ action: "warn", message: `m${i}`, severity: i < 2 ? "low" : i < 4 ? "high" : "medium" }));
    const out = enforcePolicy(list, { dismissed: [] });
    expect(out).toHaveLength(8);
    expect(out.slice(0, 2).every((f) => f.severity === "high")).toBe(true);
    expect(out.some((f) => f.severity === "low")).toBe(false);
  });

  it("deduplica por id", () => {
    const out = enforcePolicy([base({ action: "warn" }), base({ action: "warn", message: "  MENSAGEM " })], { dismissed: [] });
    expect(out).toHaveLength(1);
  });
});

const trip = {
  days: [{ n: 1, base: "a" }, { n: 2, base: "a" }, { n: 3, base: "b" }],
  places: [{ id: "p1", baseId: "a" }, { id: "p2", baseId: "b" }],
} as unknown as Trip;
const act = (fix: ReviewFinding["fix"]) => enforcePolicy([base({ fix })], { dismissed: [], trip })[0].action;

describe("enforcePolicy com a viagem (mesma base)", () => {
  it("moveToDay", () => {
    expect(act([{ kind: "moveToDay", fromDay: 1, index: 0, toDay: 3 }])).toBe("ask");
    expect(act([{ kind: "moveToDay", fromDay: 1, index: 0, toDay: 2 }])).toBe("auto");
  });
  it("swapDays", () => {
    expect(act([{ kind: "swapDays", dayA: 1, dayB: 3 }])).toBe("ask");
    expect(act([{ kind: "swapDays", dayA: 1, dayB: 2 }])).toBe("auto");
  });
  it("dia fora de trip.days vira ask", () => {
    expect(act([{ kind: "moveToDay", fromDay: 1, index: 0, toDay: 9 }])).toBe("ask");
    expect(act([{ kind: "moveToDay", fromDay: 9, index: 0, toDay: 1 }])).toBe("ask");
    expect(act([{ kind: "swapDays", dayA: 1, dayB: 9 }])).toBe("ask");
    expect(act([{ kind: "swapDays", dayA: 9, dayB: 1 }])).toBe("ask");
  });
  it("swapStop (lugar desconhecido conta como outra base)", () => {
    expect(act([{ kind: "swapStop", day: 1, index: 0, placeId: "p2", why: "" }])).toBe("ask");
    expect(act([{ kind: "swapStop", day: 1, index: 0, placeId: "zz", why: "" }])).toBe("ask");
    expect(act([{ kind: "swapStop", day: 1, index: 0, placeId: "p1", why: "" }])).toBe("auto");
  });
});

describe("regras extras", () => {
  it("fix misto vira ask; options sem fix vira ask", () => {
    const [a] = enforcePolicy([base({ fix: [{ kind: "moveItem", day: 1, index: 0, toIndex: 1 }, { kind: "setCar", base: "a", use: false }] })], { dismissed: [] });
    expect(a.action).toBe("ask");
    const [b] = enforcePolicy([base({ options: [{ label: "x", ops: [{ kind: "moveItem", day: 1, index: 0, toIndex: 1 }] }] })], { dismissed: [] });
    expect(b.action).toBe("ask");
  });
  it("R8 m-1: updateItem com patch vazio não é auto", () => {
    expect(act([{ kind: "updateItem", day: 1, index: 0, patch: {} }])).toBe("ask");
    expect(act([{ kind: "updateItem", day: 1, index: 0, patch: { slot: undefined } }])).toBe("ask");
  });
  it("time null segue auto; tip null vira ask", () => {
    expect(act([{ kind: "updateItem", day: 1, index: 0, patch: { time: null } }])).toBe("auto");
    expect(act([{ kind: "updateItem", day: 1, index: 0, patch: { tip: null } }])).toBe("ask");
  });
});

describe("findingId", () => {
  it("mesmo topic com outra redação dá o mesmo id", () => {
    const a = findingId({ category: "documents", message: "Precisa de ETIAS", topic: "etias" });
    expect(a).toBe(findingId({ category: "documents", message: "Registre o ETIAS antes", topic: "etias" }));
  });
  it("baseId longo continua com no máximo 120", () => {
    expect(findingId({ category: "car", baseId: "b".repeat(80), placeId: "p".repeat(80), day: 3, message: "x" }).length).toBeLessThanOrEqual(120);
  });
  it("é igual para a mesma mensagem com espaços, caixa e acentos diferentes", () => {
    const a = findingId({ category: "car", day: 3, message: "Estacionamento  Já reservado?" });
    const b = findingId({ category: "car", day: 3, message: " estacionamento já   reservado? " });
    const c = findingId({ category: "car", day: 3, message: "estacionamento ja reservado?" });
    expect(a).toBe(b);
    expect(a).toBe(c);
    expect(a).not.toBe(findingId({ category: "car", day: 4, message: "Estacionamento  Já reservado?" }));
  });
});

describe("CHECKLIST", () => {
  it("existe em pt e en", () => {
    for (const c of REVIEW_CATEGORIES) {
      expect(CHECKLIST.pt).toContain(c);
      expect(CHECKLIST.en).toContain(c);
    }
    expect(CHECKLIST.pt).toContain("topic");
    expect(CHECKLIST.en).toContain("topic");
  });
});

describe("checklist e fatos do viajante", () => {
  it("pt e en pedem para não levantar achado que um fato já responde", () => {
    expect(CHECKLIST.pt).toMatch(/fato já conhecido do viajante responde/);
    expect(CHECKLIST.en).toMatch(/known traveler fact already answers/);
  });
});

describe("M-a: operações que o revisor nunca propõe", () => {
  it("removeRule, addFact, removeFact, cheaper, frameCustom, renameTrip e updateDay estão na lista", () => {
    expect([...FORBIDDEN_OPS].sort()).toEqual(["addFact", "cheaper", "frameCustom", "removeFact", "removeRule", "renameTrip", "updateDay"]);
  });
  it("correção com op proibida sai inteira: sem correção, o achado vira warn", () => {
    for (const fix of [
      [{ kind: "removeRule", id: "r1" }],
      [{ kind: "addFact", text: "Tem carteira internacional" }],
      [{ kind: "removeFact", id: "f1" }],
      [{ kind: "cheaper" }],
      [{ kind: "frameCustom", instruction: "mais barato" }],
      [{ kind: "renameTrip", title: "x" }],
      [{ kind: "moveItem", day: 1, index: 0, toIndex: 1 }, { kind: "updateDay", day: 1, title: "x" }],
    ] as ReviewFinding["fix"][]) {
      const [f] = enforcePolicy([base({ message: JSON.stringify(fix), fix })], { dismissed: [] });
      expect(f.fix).toBeUndefined();
      expect(f.action).toBe("warn");
    }
  });
  it("opção com op proibida sai; as outras ficam", () => {
    const [f] = enforcePolicy(
      [
        base({
          action: "ask",
          options: [
            { label: "a", ops: [{ kind: "cheaper" }] },
            { label: "b", ops: [{ kind: "setCar", base: "a", use: false }] },
          ],
        }),
      ],
      { dismissed: [] },
    );
    expect(f.options?.map((o) => o.label)).toEqual(["b"]);
    expect(f.action).toBe("ask");
    const [g] = enforcePolicy([base({ action: "ask", options: [{ label: "a", ops: [{ kind: "removeRule", id: "r1" }] }] })], { dismissed: [] });
    expect(g.options).toBeUndefined();
    expect(g.action).toBe("warn");
    const [h] = enforcePolicy([base({ action: "ask", options: [{ label: "a", ops: [{ kind: "addFact", text: "Já comprou o ingresso" }] }] })], { dismissed: [] });
    expect(h.options).toBeUndefined();
    expect(h.action).toBe("warn");
  });
});

describe("autoBatch (I5, I9)", () => {
  const auto = (message: string, fix: ReviewFinding["fix"]) => ({ ...base({ message, fix }), id: message });

  it("dois auto no mesmo dia: o primeiro fica auto, o segundo vira ask", () => {
    const out = autoBatch([
      auto("a", [{ kind: "updateItem", day: 1, index: 0, patch: { slot: "afternoon" } }]),
      auto("b", [{ kind: "moveItem", day: 1, index: 1, toIndex: 0 }]),
      auto("c", [{ kind: "moveItem", day: 3, index: 1, toIndex: 0 }]),
    ]);
    expect(out.map((f) => f.action)).toEqual(["auto", "ask", "auto"]);
  });

  it("swapDays e moveToDay mexem nos dois dias", () => {
    const out = autoBatch([
      auto("a", [{ kind: "swapDays", dayA: 1, dayB: 2 }]),
      auto("b", [{ kind: "moveToDay", fromDay: 3, index: 0, toDay: 2 }]),
      auto("c", [{ kind: "swapStop", day: 4, index: 0, placeId: "p", why: "" }]),
      auto("d", [{ kind: "moveToDay", fromDay: 5, index: 0, toDay: 4 }]),
    ]);
    expect(out.map((f) => f.action)).toEqual(["auto", "ask", "auto", "ask"]);
  });

  it("achado já corrigido sozinho antes (autoApplied) não volta a ser aplicado: vira ask", () => {
    const out = autoBatch([auto("a", [{ kind: "moveItem", day: 1, index: 1, toIndex: 0 }])], { autoApplied: ["a"] });
    expect(out[0].action).toBe("ask");
  });

  it("ask e warn passam como vieram", () => {
    const ask = { ...base({ action: "ask", fix: [{ kind: "moveItem", day: 1, index: 1, toIndex: 0 }] }), id: "x" };
    expect(autoBatch([ask])).toEqual([ask]);
  });
});
