import { describe, expect, it } from "vitest";
import { parseUsage, usageText } from "./UsageFooter";

describe("usageText", () => {
  it("mostra usado/limite", () => {
    expect(usageText({ used: 12, limit: 250, left: 238 })).toEqual({ text: "Buscas Google este mês: 12/250", low: false });
  });
  it("fica baixo (âmbar) com menos de 25 restantes", () => {
    expect(usageText({ used: 226, limit: 250, left: 24 }).low).toBe(true);
    expect(usageText({ used: 225, limit: 250, left: 25 }).low).toBe(false);
  });
  it("em inglês", () => {
    expect(usageText({ used: 12, limit: 250, left: 238 }, "en").text).toBe("Google searches this month: 12/250");
  });
});

describe("parseUsage", () => {
  it("aceita o JSON da rota", () => {
    expect(parseUsage({ used: 3, limit: 250, left: 247, source: "local" })).toEqual({ used: 3, limit: 250, left: 247 });
  });
  it("formato inesperado → null", () => {
    expect(parseUsage(null)).toBeNull();
    expect(parseUsage({ used: "3", limit: 250, left: 247 })).toBeNull();
    expect(parseUsage({ used: 3, limit: 250 })).toBeNull();
  });
});
