import { describe, expect, it } from "vitest";
import { FOCUS_ZOOM, focusOf } from "./focus";

describe("focusOf", () => {
  it("mergulha mais perto numa cidade que num país", () => {
    expect(FOCUS_ZOOM).toEqual({ city: 11.5, region: 7, country: 5 });
    expect(focusOf({ name: "Japão", country: "Japão", latitude: 36, longitude: 138 })).toEqual({ name: "Japão", latitude: 36, longitude: 138, zoom: 5 });
    expect(focusOf({ name: "Recife", latitude: -8, longitude: -34.9 }).zoom).toBe(11.5);
  });
});
