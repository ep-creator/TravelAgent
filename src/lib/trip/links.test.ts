import { describe, expect, it } from "vitest";
import { eventsSearchUrl, flightsSearchUrl, staysSearchUrl } from "./links";

describe("links de busca", () => {
  it("voos: monta a busca em texto com origem, destino e datas", () => {
    const u = new URL(flightsSearchUrl({ origin: "São Paulo", destination: "Recife", startDate: "2026-11-04", endDate: "2026-11-08" }));
    expect(u.origin + u.pathname).toBe("https://www.google.com/travel/flights");
    expect(u.searchParams.get("q")).toBe("Voos de São Paulo para Recife em 2026-11-04 até 2026-11-08");
    expect(u.searchParams.get("hl")).toBe("pt-BR");
  });

  it("voos: sem origem nem datas", () => {
    const u = new URL(flightsSearchUrl({ destination: "Recife" }));
    expect(u.searchParams.get("q")).toBe("Voos para Recife");
  });

  it("hospedagem: cidade, datas e adultos", () => {
    const u = new URL(staysSearchUrl({ city: "Olinda, Pernambuco", startDate: "2026-11-04", endDate: "2026-11-08", adults: 2 }));
    expect(u.hostname).toBe("www.booking.com");
    expect(u.searchParams.get("ss")).toBe("Olinda, Pernambuco");
    expect(u.searchParams.get("checkin")).toBe("2026-11-04");
    expect(u.searchParams.get("checkout")).toBe("2026-11-08");
    expect(u.searchParams.get("group_adults")).toBe("2");
  });

  it("hospedagem: sem datas não manda parâmetros vazios", () => {
    const u = new URL(staysSearchUrl({ city: "Recife" }));
    expect(u.searchParams.has("checkin")).toBe(false);
    expect(u.searchParams.has("group_adults")).toBe(false);
  });

  it("eventos: busca com cidade e mês", () => {
    const u = new URL(eventsSearchUrl({ city: "Recife", month: "novembro" }));
    expect(u.searchParams.get("q")).toBe("eventos em Recife em novembro");
  });
});
