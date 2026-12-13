import { describe, expect, it } from "vitest";
import { perPerson } from "./range";

describe("perPerson", () => {
  it("divide as duas pontas pelo grupo e arredonda", () => {
    expect(perPerson({ low: 7001, high: 8000 }, 2)).toEqual({ low: 3501, high: 4000 });
    expect(perPerson({ low: 100, high: 200 }, 3)).toEqual({ low: 33, high: 67 });
  });
  it("sem ninguém no grupo, vale a faixa inteira", () => {
    expect(perPerson({ low: 100, high: 200 }, 0)).toEqual({ low: 100, high: 200 });
  });
});
