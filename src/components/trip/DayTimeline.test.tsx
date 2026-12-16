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

describe("DayTimeline: o botão principal do dia", () => {
  it("é o pedido de ajuste", () => {
    expect(filled(false)).toEqual([tx.refineDay]);
  });
  it("cede a vez ao formulário de adicionar, quando ele abre", () => {
    expect(filled(true)).not.toContain(tx.refineDay);
  });
});
