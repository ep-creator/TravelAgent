import type { Locale } from "@/lib/i18n/locale";

/**
 * Links de busca para logística. O orçamento mostra só estimativas: a busca abre no site com os filtros
 * já preenchidos e o viajante confere os valores reais lá.
 */

export function flightsSearchUrl(o: { origin?: string; destination: string; startDate?: string; endDate?: string }, locale: Locale = "pt") {
  const en = locale === "en";
  let q = o.origin
    ? en ? `Flights from ${o.origin} to ${o.destination}` : `Voos de ${o.origin} para ${o.destination}`
    : en ? `Flights to ${o.destination}` : `Voos para ${o.destination}`;
  if (o.startDate) q += en ? ` on ${o.startDate}` : ` em ${o.startDate}`;
  if (o.startDate && o.endDate) q += en ? ` through ${o.endDate}` : ` até ${o.endDate}`;
  const u = new URL("https://www.google.com/travel/flights");
  u.searchParams.set("q", q);
  u.searchParams.set("hl", en ? "en" : "pt-BR");
  return u.toString();
}

export function staysSearchUrl(o: { city: string; startDate?: string; endDate?: string; adults?: number }, locale: Locale = "pt") {
  const u = new URL(locale === "en" ? "https://www.booking.com/searchresults.en-us.html" : "https://www.booking.com/searchresults.pt-br.html");
  u.searchParams.set("ss", o.city);
  if (o.startDate && o.endDate) {
    u.searchParams.set("checkin", o.startDate);
    u.searchParams.set("checkout", o.endDate);
  }
  if (o.adults) u.searchParams.set("group_adults", String(o.adults));
  return u.toString();
}

export function eventsSearchUrl(o: { city: string; month?: string }, locale: Locale = "pt") {
  const u = new URL("https://www.google.com/search");
  const q = locale === "en"
    ? o.month ? `events in ${o.city} in ${o.month}` : `events in ${o.city}`
    : o.month ? `eventos em ${o.city} em ${o.month}` : `eventos em ${o.city}`;
  u.searchParams.set("q", q);
  return u.toString();
}
