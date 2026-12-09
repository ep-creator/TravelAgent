import { vi } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { frameBudget } from "@/lib/frame/budget";
import type { Stay } from "@/lib/sources/stays";
import { reconcileLodging } from "../../lodging";
import type { Trip } from "../../schema";

const stay = (name: string, nightly: number, breakfast = true): Stay => ({
  name,
  nightly: { low: nightly, high: nightly },
  amenities: [],
  breakfast,
  source: "google",
});

/** Lisboa (3 noites, 3 hotéis no bairro) e Porto (2 noites), com os itens de hospedagem já gerados e um item editado à mão. */
export function lodgingTrip(): Trip {
  const frame = exampleFrame();
  frame.status = "approved";
  frame.bases[0].areas[0].stays = [stay("Hotel Baixa Sol", 600), stay("Pousada do Rossio", 300, false), stay("Hotel Alfama Mar", 900)];
  frame.flights.options = [
    { label: "best", price: { low: 10000, high: 10000 }, airlines: ["TAP"], stops: 0, durationMin: 540, source: "google" },
    { label: "cheapest", price: { low: 7000, high: 7000 }, airlines: ["Azul"], stops: 1, durationMin: 800, source: "google" },
  ];
  frame.budget = frameBudget(frame, { inferred: [] });
  const day = (n: number, base: string, items: Trip["days"][number]["items"]): Trip["days"][number] => ({
    n,
    type: "normal",
    base,
    title: `Dia ${n}`,
    summary: "",
    items,
  });
  const manual = (title: string) => ({ slot: "morning" as const, placeId: null, title, note: "feito à mão", walkMinFromPrev: null, role: "anchor" as const });
  const trip: Trip = {
    id: "abcdefghij",
    createdAt: "2026-10-05T12:00:00.000Z",
    profile: { inferred: [], lodging: { type: "hotel", breakfast: "nice" } },
    climate: null,
    places: [],
    days: [
      day(1, "lisboa", [manual("Passeio na Alfama")]),
      day(2, "lisboa", [manual("Torre de Belém")]),
      day(3, "lisboa", [manual("Sintra")]),
      day(4, "porto", [manual("Ribeira")]),
      day(5, "porto", [manual("Livraria Lello")]),
    ],
    overview: { why: "", neighborhoods: [], checklist: [] },
    frame,
  };
  return reconcileLodging(trip);
}

export const HOTELS_URL = "serpapi.com";

/** Fetch simulado: cada serviço responde pelo que o teste definir (Google Hotels, Overpass, geocódigo). */
export function routedFetch(routes: { google?: unknown; overpass?: unknown; geocode?: unknown }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("serpapi.com")
      ? routes.google
      : url.includes("overpass")
        ? routes.overpass
        : url.includes("open-meteo") || url.includes("nominatim")
          ? routes.geocode
          : undefined;
    return new Response(JSON.stringify(body ?? (url.includes("overpass") ? { elements: [] } : {})), { status: 200 });
  });
}

export const luganodante = {
  properties: [
    {
      name: "Hotel Luganodante Lisboa",
      gps_coordinates: { latitude: 38.714, longitude: -9.135 },
      rate_per_night: { extracted_lowest: 450 },
      total_rate: { extracted_lowest: 1350 },
      overall_rating: 4.5,
      reviews: 300,
      amenities: ["Free breakfast"],
    },
  ],
};
