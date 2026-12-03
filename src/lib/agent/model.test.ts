import { describe, expect, it } from "vitest";
import { CHAT_DEFAULTS, PLANNER_DEFAULTS, modelChain } from "./model";

describe("modelChain", () => {
  it("usa os padrões quando não há variável", () =>
    expect(modelChain(undefined, undefined, { primary: "a", fallbacks: ["b"] })).toEqual(["a", "b"]));
  it("variáveis substituem e não repetem o principal", () =>
    expect(modelChain(" x ", "x, y ,", { primary: "a", fallbacks: ["b"] })).toEqual(["x", "y"]));
  it("usa apenas modelos Gemini 4 nos padrões de chat e planner", () => {
    for (const cfg of [CHAT_DEFAULTS, PLANNER_DEFAULTS]) {
      const ids = [cfg.primary, ...cfg.fallbacks];
      for (const id of ids) {
        expect(id).toMatch(/^gemini-4-/);
        expect(id).not.toMatch(/^gemini-3/);
      }
    }
  });
});
