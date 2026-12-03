/**
 * Links de busca para logística. O orçamento mostra só estimativas: a busca abre no site com os filtros
 * já preenchidos e o viajante confere os valores reais lá.
 */

export function flightsSearchUrl(o: { origin?: string; destination: string; startDate?: string; endDate?: string }) {
  let q = o.origin ? `Voos de ${o.origin} para ${o.destination}` : `Voos para ${o.destination}`;
  if (o.startDate) q += ` em ${o.startDate}`;
  if (o.startDate && o.endDate) q += ` até ${o.endDate}`;
  const u = new URL("https://www.google.com/travel/flights");
  u.searchParams.set("q", q);
  u.searchParams.set("hl", "pt-BR");
  return u.toString();
}

export function staysSearchUrl(o: { city: string; startDate?: string; endDate?: string; adults?: number }) {
  const u = new URL("https://www.booking.com/searchresults.pt-br.html");
  u.searchParams.set("ss", o.city);
  if (o.startDate && o.endDate) {
    u.searchParams.set("checkin", o.startDate);
    u.searchParams.set("checkout", o.endDate);
  }
  if (o.adults) u.searchParams.set("group_adults", String(o.adults));
  return u.toString();
}

export function eventsSearchUrl(o: { city: string; month?: string }) {
  const u = new URL("https://www.google.com/search");
  u.searchParams.set("q", o.month ? `eventos em ${o.city} em ${o.month}` : `eventos em ${o.city}`);
  return u.toString();
}
