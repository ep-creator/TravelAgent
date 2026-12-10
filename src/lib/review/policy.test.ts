import { describe, expect, it } from "vitest";
import { CHECKLIST } from "./checklist.text";
import { enforcePolicy, findingId } from "./policy";
import type { ReviewFinding } from "./schema";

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

describe("findingId", () => {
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
    expect(CHECKLIST.pt).toContain("documents");
    expect(CHECKLIST.en).toContain("documents");
  });
});
