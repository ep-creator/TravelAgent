import { describe, expect, it } from "vitest";
import { numberFmt, ratingFmt } from "./format";

describe("formatters", () => {
  it("group thousands by locale", () => {
    expect(numberFmt("pt").format(1234)).toBe("1.234");
    expect(numberFmt("en").format(1234)).toBe("1,234");
  });

  it("ratings keep one decimal", () => {
    expect(ratingFmt("pt").format(4.5)).toBe("4,5");
    expect(ratingFmt("en").format(4)).toBe("4.0");
  });
});
