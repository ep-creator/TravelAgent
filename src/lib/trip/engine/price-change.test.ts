import { describe, expect, it } from "vitest";
import type { TripFrame } from "@/lib/frame/schema";
import type { Trip } from "../schema";
import { lodgingTrip } from "./__fixtures__/trip";
import { priceChange } from "./price-change";

/** A viagem de exemplo com o esqueleto mudado por `edit` (Lisboa usa o hotel de 600; o voo, a opção de 10000). */
const changed = (edit: (f: TripFrame) => void, trip: Trip = lodgingTrip()): Trip => {
  const next = structuredClone(trip);
  edit(next.frame!);
  return next;
};
const withRange = (low: number, high: number) =>
  changed((f) => {
    f.bases[0].areas[0].stays[0].nightly = { low, high };
  });
const withTicket = (trip: Trip, price: number): Trip => {
  const next = structuredClone(trip);
  next.days[0].items.find((i) => i.role === "anchor")!.price = { low: price, high: price };
  return next;
};

describe("priceChange", () => {
  it("baixou: hotel ou voo mais barato", () => {
    expect(priceChange(lodgingTrip(), changed((f) => void (f.bases[0].chosenStay = 1)))).toBe("lower");
    expect(priceChange(lodgingTrip(), changed((f) => void (f.flights.chosen = 1)))).toBe("lower");
  });

  it("não baixou: tudo igual ou mais caro", () => {
    expect(priceChange(lodgingTrip(), lodgingTrip())).toBe("notLower");
    expect(priceChange(lodgingTrip(), changed((f) => void (f.bases[0].chosenStay = 2)))).toBe("notLower");
  });

  it("faixa: baixou se nenhuma ponta subiu e uma desceu; uma ponta para cada lado não prova nada", () => {
    const before = withRange(400, 600);
    expect(priceChange(before, withRange(300, 600))).toBe("lower");
    expect(priceChange(before, withRange(400, 700))).toBe("notLower");
    expect(priceChange(before, withRange(300, 700))).toBe("unknown");
  });

  it("hospedagem que mudou e está sem preço real de um lado: não dá para comparar", () => {
    const noPrice = changed((f) => void delete f.bases[0].areas[0].stays[0].nightly);
    const cheap = (trip: Trip) => changed((f) => void (f.bases[0].chosenStay = 1), trip);
    expect(priceChange(noPrice, cheap(noPrice))).toBe("unknown");
    const estimated = changed((f) => {
      f.bases[0].areas[0].stays[1].source = "osm";
    });
    expect(priceChange(estimated, cheap(estimated))).toBe("unknown");
    expect(priceChange(lodgingTrip(), changed((f) => void (f.bases[0].chosenStay = null)))).toBe("unknown");
  });

  it("hospedagem sem preço que não mudou não atrapalha a comparação do resto", () => {
    const portoNoPrice = changed((f) => void delete f.bases[1].areas[0].stays[0].nightly);
    expect(priceChange(portoNoPrice, changed((f) => void (f.bases[0].chosenStay = 1), portoNoPrice))).toBe("lower");
  });

  it("voo: sem opção de um lado não compara; sem opção nos dois, compara o resto", () => {
    const noFlight = changed((f) => void (f.flights.options = []));
    expect(priceChange(lodgingTrip(), noFlight)).toBe("unknown");
    expect(priceChange(noFlight, noFlight)).toBe("notLower");
    expect(priceChange(noFlight, changed((f) => void (f.bases[0].chosenStay = 1), noFlight))).toBe("lower");
  });

  it("o mesmo trecho só reestimado pela planejadora não conta como preço que baixou", () => {
    expect(priceChange(lodgingTrip(), changed((f) => void (f.legs[1].costPerPerson = { low: 50, high: 60 })))).toBe("unknown");
  });

  it("trecho novo sem preço: não dá para comparar", () => {
    const bus = (costPerPerson?: { low: number; high: number }) =>
      changed((f) => void (f.legs[1] = { from: "Lisboa", to: "Porto", mode: "bus", source: "estimate", ...(costPerPerson && { costPerPerson }) }));
    expect(priceChange(lodgingTrip(), bus())).toBe("unknown");
    expect(priceChange(lodgingTrip(), bus({ low: 0, high: 0 }))).toBe("unknown");
    expect(priceChange(lodgingTrip(), bus({ low: 50, high: 80 }))).toBe("lower");
  });

  it("o total com os passeios também precisa baixar", () => {
    const cheaperHotel = changed((f) => void (f.bases[0].chosenStay = 1));
    expect(priceChange(withTicket(lodgingTrip(), 10), withTicket(cheaperHotel, 10))).toBe("lower");
    expect(priceChange(withTicket(lodgingTrip(), 10), withTicket(cheaperHotel, 5000))).toBe("unknown");
  });

  it("moedas diferentes ou viagem sem plano aprovado: não dá para comparar", () => {
    expect(priceChange(lodgingTrip(), changed((f) => void (f.currency = "EUR")))).toBe("unknown");
    expect(priceChange({ ...lodgingTrip(), frame: undefined }, lodgingTrip())).toBe("unknown");
  });
});
