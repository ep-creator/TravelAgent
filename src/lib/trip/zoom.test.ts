import { describe, expect, it } from "vitest";
import { nextZoom } from "./zoom";

describe("nextZoom", () => {
  it("aproxima na atividade clicada", () => expect(nextZoom(undefined, "a")).toBe("a"));
  it("clicar de novo na mesma volta ao dia inteiro", () => expect(nextZoom("a", "a")).toBeUndefined());
  it("outra atividade troca o zoom", () => expect(nextZoom("a", "b")).toBe("b"));
  it("atividade sem lugar não mexe no mapa", () => expect(nextZoom("a", null)).toBe("a"));
});
