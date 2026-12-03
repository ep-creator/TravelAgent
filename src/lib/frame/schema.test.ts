import { describe, expect, it } from "vitest";
import { exampleFrame } from "./__fixtures__/frame";
import { TripFrameSchema } from "./schema";

describe("TripFrameSchema", () => {
  it("aceita o frame de exemplo", () => {
    expect(TripFrameSchema.safeParse(exampleFrame()).success).toBe(true);
  });
  it("recusa status inválido", () => {
    expect(
      TripFrameSchema.safeParse({ ...exampleFrame(), status: "ok" }).success,
    ).toBe(false);
  });
  it("preserva USD em currency", () => {
    const r = TripFrameSchema.parse({ ...exampleFrame(), currency: "USD" });
    expect(r.currency).toBe("USD");
  });
  it("link de estadia ou voo: aceita http(s); outro esquema ou lixo vira ausente sem quebrar o frame", () => {
    const f = exampleFrame();
    const stay = f.bases[0].areas[0].stays[0];
    const withLinks = (stayLink: unknown, flightLink: unknown) => ({
      ...f,
      bases: [{ ...f.bases[0], areas: [{ ...f.bases[0].areas[0], stays: [{ ...stay, link: stayLink }] }] }, f.bases[1]],
      flights: { ...f.flights, options: [{ ...f.flights.options[0], link: flightLink }] },
    });
    const pick = (r: ReturnType<typeof TripFrameSchema.safeParse>) => {
      expect(r.success).toBe(true);
      return [r.data!.bases[0].areas[0].stays[0].link, r.data!.flights.options[0].link];
    };

    expect(pick(TripFrameSchema.safeParse(withLinks("https://hotel.example/q?a=1", "http://voo.example/x")))).toEqual([
      "https://hotel.example/q?a=1",
      "http://voo.example/x",
    ]);
    expect(pick(TripFrameSchema.safeParse(withLinks("javascript:alert(1)", "data:text/html,oi")))).toEqual([undefined, undefined]);
    expect(pick(TripFrameSchema.safeParse(withLinks("não é link", 42)))).toEqual([undefined, undefined]);
    expect(pick(TripFrameSchema.safeParse(withLinks(undefined, undefined)))).toEqual([undefined, undefined]);
  });
  it("searchUrl do voo: aceita http(s); inválido vira ausente sem quebrar o frame", () => {
    const f = exampleFrame();
    const parse = (searchUrl: unknown) => TripFrameSchema.safeParse({ ...f, flights: { ...f.flights, searchUrl } });
    expect(parse("https://www.google.com/travel/flights?q=x").data?.flights.searchUrl).toBe("https://www.google.com/travel/flights?q=x");
    for (const bad of ["javascript:alert(1)", "lixo", 7, undefined]) {
      const r = parse(bad);
      expect(r.success).toBe(true);
      expect(r.data?.flights.searchUrl).toBeUndefined();
    }
  });
});
