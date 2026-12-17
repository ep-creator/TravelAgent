import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getDict } from "@/lib/i18n/dict";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { DayTimeline } from "./DayTimeline";

const tx = getDict("pt").trip;
const noop = () => {};

/** Os nomes dos botões cheios do dia. */
const filled = (addingStop: boolean) => {
  const trip = lodgingTrip();
  const html = renderToStaticMarkup(<DayTimeline trip={trip} day={trip.days[0]} byId={new Map()} addingStop={addingStop} onToggleAddStop={noop} onOpenRefine={noop} onAddStop={noop} />);
  return [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>(.*?)<\/button>/g)].filter(([, cls]) => cls.split(" ").includes("bg-ink")).map(([, , label]) => label);
};

describe("DayTimeline: a moeda do preço de cada parada", () => {
  it.each([
    { name: "sem esqueleto, \"US$\" segue em reais", plan: undefined, price: "≈ R$ 80–150" },
    { name: "com esqueleto em reais, não muda", plan: "BRL", price: "≈ R$ 80–150" },
    { name: "com esqueleto em dólar, não muda", plan: "USD", price: "≈ US$ 80–150" },
  ])("$name", ({ plan, price }) => {
    const base = lodgingTrip();
    const trip = { ...base, frame: plan ? { ...base.frame!, currency: plan } : undefined, profile: { ...base.profile, budget: { amount: 9000, currency: "US$" } } };
    const stop = { slot: "morning" as const, placeId: null, title: "Museu", note: "", walkMinFromPrev: null, price: { low: 80, high: 150 } };
    const html = renderToStaticMarkup(<DayTimeline trip={trip} day={{ ...trip.days[0], items: [stop] }} byId={new Map()} />);
    expect(html).toContain(price);
  });
});

describe("DayTimeline: o botão principal do dia", () => {
  it("é o pedido de ajuste", () => {
    expect(filled(false)).toEqual([tx.refineDay]);
  });
  it("cede a vez ao formulário de adicionar, quando ele abre", () => {
    expect(filled(true)).not.toContain(tx.refineDay);
  });
});
