import { describe, expect, it } from "vitest";
import { AREA_MAX_KM } from "./areas";

describe("AREA_MAX_KM", () => {
  it("a distância máxima depende do tipo de destino", () => {
    expect(AREA_MAX_KM).toEqual({ city: 25, region: 800, country: 5000 });
  });
});
