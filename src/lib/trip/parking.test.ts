import { describe, expect, it } from "vitest";
import { parkingOf, parkingStateOf, satisfiesParking } from "./parking";

describe("parkingOf", () => {
  it("menção positiva é onsite; só negativas é none; sem menção é não confirmado", () => {
    expect(parkingOf(["Free parking", "Wi-Fi"])).toBe("onsite");
    expect(parkingOf(["No parking"])).toBe("none");
    expect(parkingOf(["Sem estacionamento"])).toBe("none");
    expect(parkingOf(["Parking not available"])).toBe("none");
    expect(parkingOf(["Free Wi-Fi"])).toBeUndefined();
    expect(parkingOf([])).toBeUndefined();
  });
  it("uma menção positiva vence uma negativa", () => {
    expect(parkingOf(["No valet", "Free parking"])).toBe("onsite");
  });
});

describe("parkingStateOf", () => {
  it("o campo salvo vence; sem campo (hotel antigo), vale o que as comodidades dizem", () => {
    expect(parkingStateOf({ parking: "nearby", amenities: ["No parking"] })).toBe("nearby");
    expect(parkingStateOf({ amenities: ["Free parking"] })).toBe("onsite");
    expect(parkingStateOf({ amenities: ["No parking"] })).toBe("none");
    expect(parkingStateOf({ amenities: [] })).toBeUndefined();
    expect(parkingStateOf({})).toBeUndefined();
  });
});

describe("satisfiesParking", () => {
  it("none nunca cumpre", () => {
    expect(satisfiesParking({ parking: "none" }, "nearby")).toBe(false);
    expect(satisfiesParking({ parking: "none" }, "onsite")).toBe(false);
  });
});
