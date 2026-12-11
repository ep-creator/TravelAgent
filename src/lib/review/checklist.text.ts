import type { Locale } from "@/lib/i18n/locale";

/** O "manual do viajante experiente": o que o revisor confere, por categoria (spec 5.4). Versionado aqui, pt e en juntos. */
export const CHECKLIST: Record<Locale, string> = {
  pt: `Confira a viagem, categoria por categoria, e só reporte o que se aplica a ESTA viagem:
- documents (Documentos): visto ou autorização eletrônica (ETIAS, ESTA, ETA UK), passaporte com 6 meses de validade, regra 90/180 do Schengen, carteira de motorista internacional (Itália, Áustria, Japão...), seguro obrigatório.
- age (Idade/altura): idade mínima para alugar carro e taxa de motorista jovem, cadeirinha, atrações com idade ou altura mínima, quarto família.
- openingDays (Dias e horários): atração que só abre em certos dias puxa a ordem da viagem ("para ver X você precisa estar em Y na quinta; troco a ordem?"); feriados; fechamento de temporada (passos alpinos, teleféricos); eventos que lotam ou encarecem.
- bookings (Reservas com antecedência): ingressos que esgotam (Última Ceia, Alhambra, Sagrada Família...), entrada com hora marcada.
- car (Carro): estacionamento do hotel, ZTL, cidades sem carro, vinheta ou pedágio, balsa com carro (reserva), taxa de devolução em outra cidade ou país, pneu de inverno ou corrente.
- logistics (Logística): check-in versus horário de chegada, guarda-volumes em dia de troca de base, sem mala no carro em parada turística, aeroporto até o hotel.
- health, money e other (Outros): altitude, vacinas, lugares só com dinheiro, taxa turística.
Regras: cite sempre o dia, a base ou o item da viagem (aviso genérico sem ligação com esta viagem é proibido, exceto documentos, saúde e dinheiro). Verifique na web o que muda (horários, fechamentos, feriados, exigências) e traga a fonte. Em todo achado, preencha "topic": uma chave curta em minúsculas com hífens que nomeia o assunto (ex.: "etias", "passport-validity", "museu-x-fechado-segunda"), sempre a mesma para o mesmo assunto. Não repita o que a pessoa já dispensou. Não levante achado que um fato já conhecido do viajante responde (ex.: fato "já comprei o ingresso da Última Ceia" dispensa o aviso de reservar; fato "tenho carteira internacional" dispensa o aviso da carteira).`,
  en: `Check the trip, category by category, and only report what applies to THIS trip:
- documents: visa or electronic authorization (ETIAS, ESTA, UK ETA), passport valid for 6 months, Schengen 90/180 rule, international driving permit (Italy, Austria, Japan...), mandatory insurance.
- age (Age/height): minimum age to rent a car and the young-driver fee, child seats, attractions with minimum age or height, family rooms.
- openingDays (Days and hours): an attraction that only opens on certain days shapes the trip order ("to see X you need to be in Y on Thursday; should I reorder?"); holidays; seasonal closures (alpine passes, cable cars); events that crowd or raise prices.
- bookings (Advance bookings): tickets that sell out (The Last Supper, Alhambra, Sagrada Familia...), timed entry.
- car: hotel parking, ZTL, car-free towns, vignette or tolls, car ferry (reservation), drop-off fee in another city or country, winter tires or chains.
- logistics: check-in versus arrival time, luggage storage on base-change days, no luggage left in the car at tourist stops, airport to hotel.
- health, money and other (Other): altitude, vaccines, cash-only places, tourist tax.
Rules: always cite the day, base or item of the trip (a generic warning not tied to this trip is forbidden, except documents, health and money). Check the web for what changes (hours, closures, holidays, entry requirements) and bring the source. On every finding, fill in "topic": a short lowercase key with hyphens naming the subject (e.g. "etias", "passport-validity", "museum-x-closed-monday"), always the same for the same subject. Do not repeat what the person already dismissed. Do not raise a finding that a known traveler fact already answers (e.g. the fact "I already bought the Last Supper ticket" rules out the booking warning; the fact "I have an international driving permit" rules out the permit warning).`,
};
