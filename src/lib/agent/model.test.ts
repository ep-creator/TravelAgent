import { describe, expect, it } from "vitest";
import { modelChain } from "./model";

describe("modelChain", () => {
  it("usa os padrões quando não há variável", () =>
    expect(modelChain(undefined, undefined, { primary: "a", fallbacks: ["b"] })).toEqual(["a", "b"]));
  it("variáveis substituem e não repetem o principal", () =>
    expect(modelChain(" x ", "x, y ,", { primary: "a", fallbacks: ["b"] })).toEqual(["x", "y"]));
});
