import { describe, expect, it } from "vitest";
import { FRAME_REQUIRED, frameRequired } from "./body";

describe("frameRequired", () => {
  it("português igual à constante; inglês traduzido", () => {
    expect(frameRequired("pt")).toBe(FRAME_REQUIRED);
    expect(frameRequired("en")).toBe("Approve the trip outline first.");
  });
});
