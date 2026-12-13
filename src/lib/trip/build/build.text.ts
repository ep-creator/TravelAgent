import type { TravelerProfile } from "@/lib/profile";
import type { TripFrame } from "@/lib/frame/schema";
import type { Locale } from "@/lib/i18n/locale";

/**
 * Os textos de `buildTrip`: o prompt da planejadora do roteiro, as linhas do dossiê e o que o código escreve
 * na viagem e no progresso. O português é o de sempre; o inglês diz o mesmo (mude os dois juntos).
 */

type PlanBody = {
  days: number;
  usedLine: string;
  brief: string;
  avoidLine: string;
  climateLine: string;
  dayLines: string;
  baseBlocks: string;
  paceRule: string;
  freeHalf: string;
  currency: string;
};

export const BUILD_TEXT = {
  pt: {
    pace: {
      slow: { label: "tranquilo", rule: "1 âncora + 1 secundária" },
      balanced: { label: "moderado", rule: "2 âncoras" },
      intense: { label: "intenso", rule: "3 âncoras" },
    } as Record<NonNullable<TravelerProfile["pacing"]>, { label: string; rule: string }>,
    mode: { flight: "Avião", train: "Trem", bus: "Ônibus", car: "Carro", ferry: "Balsa" } as Record<TripFrame["legs"][number]["mode"], string>,
    dirs: ["N", "NE", "L", "SE", "S", "SO", "O", "NO"],
    zone: (z: string) => `Zona ${z}`,
    weekdays: ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"],
    weekdayShort: { sun: "dom", mon: "seg", tue: "ter", wed: "qua", thu: "qui", fri: "sex", sat: "sáb" } as Record<string, string>,
    dateLabel: (dd: string, mm: string) => `${dd}/${mm}`,
    fromCenter: "do centro",
    fromLodging: "da hospedagem",
    rating: (r: number, n?: number) => ` | nota ${r}${n !== undefined ? ` (${n} avaliações)` : ""}`,
    closed: (days: string) => ` | fecha ${days}`,
    hours: (h: string) => ` | Horário: ${h}`,
    star: " | ★ destaque do esqueleto",
    dayLine: (n: number, when: string, base: string, type: string, how: string) => `- Dia ${n}${when} — ${base} — ${type}${how}`,
    stay: (name: string, area?: string) => `Hospedagem escolhida: ${name}${area ? ` (bairro ${area})` : ""}`,
    area: (name: string) => `Bairro escolhido: ${name}`,
    anchors: (list: string) => `Âncoras sugeridas no esqueleto: ${list}`,
    dayTrips: (list: string) => `Bate-voltas possíveis (dia "daytrip"): ${list}`,
    noAttractions: "(nenhuma atração encontrada — use tempo livre)",
    freeHalf: (smallChild: boolean) =>
      `\n- Inclua um meio dia livre a cada ~4 dias (um período sem atração, placeId null), ${smallChild ? "porque há criança pequena" : "pelo ritmo tranquilo"}.`,
    avoid: (list: string) => `\nEvitar estritamente: ${list}.`,
    used: (list: string) => `\n- Lugares/passeios já usados nos dias anteriores (NÃO repita em nenhum dia deste bloco): ${list}.`,
    body: (o: PlanBody) => `Monte o roteiro de ${o.days} dia(s) em cima do esqueleto aprovado, pensando PRIMEIRO nas melhores atrações e passeios para ESTE viajante e encaixando-os nos dias certos. As refeições NÃO são com você: o código encaixa café, almoço e jantar perto das âncoras.${o.usedLine}

Dossiê do viajante:
${o.brief}${o.avoidLine}

Clima típico: ${o.climateLine}

Plano de dias (fixo: não mude a ordem nem a base — confira o dia da semana para não agendar lugar fechado):
${o.dayLines}

Atrações reais por base (use o código curto exato como "P1", "P2" em placeId, nos dias da base delas):
${o.baseBlocks}

Regras de curadoria e logística:
- Exatamente ${o.days} dia(s), com o mesmo "n" do plano.
- Prioridade máxima às atrações: em TODO dia intermediário (do Dia 2 até o penúltimo dia, inclusive em dias de troca de base entre cidades), preencha NO MÍNIMO 2 atrações ou visitas reais da lista (${o.paceRule}). Nunca devolva dia intermediário vazio ("free") se ainda há atrações reais disponíveis.${o.freeHalf}
- Confira datas e funcionamento: respeite o dia da semana e qualquer aviso "fecha ..." ou "Horário:" na lista (ex.: não coloque museu fechado às segundas na segunda-feira).
- type: num dia "travel" devolva "travel". Num dia "normal" devolva "normal", "daytrip" (bate-volta da lista da base) ou "free" (apenas se realmente não houver atrações).
- Coesão geográfica (MUITO importante): agrupe no mesmo dia paradas da MESMA Zona (ex.: manhã e tarde na Zona A, ou zonas vizinhas). Nunca mande o viajante cruzar a cidade sem motivo. No início ou fim do dia, dê preferência a lugares mais perto da hospedagem.
- Dia de chegada (Dia 1) e partida (último dia): o trecho é o do esqueleto; no máximo uma atividade leve (role "secondary") perto da hospedagem ou da chegada. Em dias de troca de base no meio da viagem, inclua ao menos 2 atrações reais (antes de partir ou ao chegar na nova base).
- slot só morning, afternoon, sunset ou evening. Nada de restaurante, café ou almoço nos itens.
- time: informe horário sugerido no formato "HH:MM" (ex.: "09:30", "14:30") quando abertura, hora marcada ou luz do pôr do sol importarem; deixe null quando o horário puder ser livre.
- Não repita atração na viagem. Use sempre o código curto ("P1", "P2"...) em placeId. Sem atração adequada, use placeId null.
- title e summary do dia: dê títulos memoráveis com bairro, clima ou ritmo do dia (ex.: "Alfama pelas vielas e miradouros no pôr do sol"), nunca genéricos como "Dia 2".
- note: 1 a 2 frases vivas e específicas para ESTE viajante — explique por que o lugar combina com o grupo, o que observar lá e por que vale o passeio.
- durationMin: tempo realista no lugar.
- tip: inclua uma dica prática concreta em TODA âncora (se precisa comprar ingresso antecipado / horário marcado, melhor horário para evitar fila, teleférico/passe ou ponto de vista).
- price: ingresso estimado por pessoa, em faixa, na moeda ${o.currency} (0–0 se grátis); null sem lugar.
- Nunca cite lugar que não esteja na lista. Nada de notas nem horários de funcionamento inventados.
- Não escreva o nome do hotel nem fale de check-in nos textos: o código cuida da hospedagem.
- Textos em português do Brasil.
- overview.why: 2 frases sobre a lógica da viagem. neighborhoods: os bairros escolhidos no esqueleto, com o motivo. checklist: 3 a 6 itens práticos específicos para o destino e para o roteiro (ex.: deslocamento aeroporto–bairro, passe de transporte local, reservas antecipadas para as âncoras escolhidas).
- overview.essentials: preencha TODOS os 7 campos de preparação prática com detalhes concretos para ESTE destino, origem, mês/clima e roteiro (nada genérico): documents (visto/passaporte/vacina/seguro), money (moeda, cartão, impostos e gorjeta típica), connectivity (tomada/voltagem e chip/eSIM), gettingAround (aeroporto→bairro, transporte público/estacionamento/pedágio), packing (roupa certa para o clima real e passeios), safetyAndEtiquette (cuidados reais de segurança e etiqueta local), bookings (o que reservar antes e com quanta antecedência).`,
    missingProfile: (m: string) => `Falta no perfil: ${m}.`,
    climateDetail: "Sem mês definido; o clima fica de fora.",
    climateLine: (hi: number, lo: number, rain: number, years: string) => `máximas ~${hi} °C, mínimas ~${lo} °C, chuva em ${rain}% dos dias (média ${years})`,
    climateUnknown: "desconhecido",
    attractionsFound: (n: number, bases: number) => `${n} ${n === 1 ? "atração" : "atrações"} em ${bases} ${bases === 1 ? "base" : "bases"}`,
    pickedNote: (name: string, base: string) => `${name} em ${base}, selecionado entre os destaques locais.`,
    hoursTip: (h: string) => `Horário: ${h}.`,
    dayLeftFree: (n: number) => `Dia ${n} ficou livre: nenhuma atração da lista.`,
    dayTitle: (n: number) => `Dia ${n}`,
    removed: (n: number) => `${n} ${n === 1 ? "item fora da lista removido" : "itens fora da lista removidos"}.`,
    foodQueryLike: (like: string) => `restaurantes ${like}`,
    foodQueryVeg: "restaurantes vegetarianos",
    foodFound: (n: number) => `${n} ${n === 1 ? "lugar para comer" : "lugares para comer"} perto das atrações.`,
    foodNone: "Não achei onde comer perto das atrações; as refeições ficam livres.",
    foodNoAnchors: "Sem atrações para buscar comida perto.",
  },
  en: {
    pace: {
      slow: { label: "relaxed", rule: "1 anchor + 1 secondary" },
      balanced: { label: "moderate", rule: "2 anchors" },
      intense: { label: "packed", rule: "3 anchors" },
    } as Record<NonNullable<TravelerProfile["pacing"]>, { label: string; rule: string }>,
    mode: { flight: "Plane", train: "Train", bus: "Bus", car: "Car", ferry: "Ferry" } as Record<TripFrame["legs"][number]["mode"], string>,
    dirs: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
    zone: (z: string) => `Zone ${z}`,
    weekdays: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    weekdayShort: { sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat" } as Record<string, string>,
    dateLabel: (dd: string, mm: string) => `${mm}/${dd}`,
    fromCenter: "from the center",
    fromLodging: "from the lodging",
    rating: (r: number, n?: number) => ` | rated ${r}${n !== undefined ? ` (${n} reviews)` : ""}`,
    closed: (days: string) => ` | closed ${days}`,
    hours: (h: string) => ` | Hours: ${h}`,
    star: " | ★ trip outline highlight",
    dayLine: (n: number, when: string, base: string, type: string, how: string) => `- Day ${n}${when} — ${base} — ${type}${how}`,
    stay: (name: string, area?: string) => `Chosen lodging: ${name}${area ? ` (neighborhood ${area})` : ""}`,
    area: (name: string) => `Chosen neighborhood: ${name}`,
    anchors: (list: string) => `Anchors suggested in the trip outline: ${list}`,
    dayTrips: (list: string) => `Possible day trips ("daytrip" day): ${list}`,
    noAttractions: "(no attractions found; use free time)",
    freeHalf: (smallChild: boolean) =>
      `\n- Include a free half day every ~4 days (a time slot with no attraction, placeId null), ${smallChild ? "because there's a small child" : "for the relaxed pace"}.`,
    avoid: (list: string) => `\nStrictly avoid: ${list}.`,
    used: (list: string) => `\n- Places/outings already used on earlier days (do NOT repeat them on any day of this block): ${list}.`,
    body: (o: PlanBody) => `Build the itinerary for ${o.days} day(s) on top of the approved trip outline, thinking FIRST about the best attractions and outings for THIS traveler and fitting them into the right days. Meals are NOT your job: the code fits breakfast, lunch and dinner near the anchors.${o.usedLine}

Traveler dossier:
${o.brief}${o.avoidLine}

Typical weather: ${o.climateLine}

Day plan (fixed: don't change the order or the base; check the weekday so you don't schedule a closed place):
${o.dayLines}

Real attractions per base (use the exact short code like "P1", "P2" in placeId, on the days of their base):
${o.baseBlocks}

Curation and logistics rules:
- Exactly ${o.days} day(s), with the same "n" as the plan.
- Attractions come first: on EVERY middle day (from Day 2 to the second-to-last day, including days that switch bases between cities), fill in AT LEAST 2 real attractions or visits from the list (${o.paceRule}). Never return an empty middle day ("free") if real attractions are still available.${o.freeHalf}
- Check dates and opening days: respect the weekday and any "closed ..." or "Hours:" note in the list (e.g. don't put a museum that's closed on Mondays on a Monday).
- type: on a "travel" day return "travel". On a "normal" day return "normal", "daytrip" (a day trip from the base's list) or "free" (only if there really are no attractions).
- Geographic cohesion (VERY important): group stops from the SAME Zone on the same day (e.g. morning and afternoon in Zone A, or neighboring zones). Never send the traveler across town for no reason. At the start or end of the day, prefer places closer to the lodging.
- Arrival day (Day 1) and departure day (last day): the leg is the outline's; at most one light activity (role "secondary") near the lodging or the arrival point. On base-switching days mid-trip, include at least 2 real attractions (before leaving or on arrival at the new base).
- slot only morning, afternoon, sunset or evening. No restaurants, coffee or lunch in the items.
- time: give a suggested time in "HH:MM" format (e.g. "09:30", "14:30") when opening time, a booked slot or sunset light matters; leave null when the time can be flexible.
- Don't repeat an attraction during the trip. Always use the short code ("P1", "P2"...) in placeId. With no suitable attraction, use placeId null.
- Day title and summary: give memorable titles with the neighborhood, weather or pace of the day (e.g. "Alfama's alleys and viewpoints at sunset"), never generic ones like "Day 2".
- note: 1 to 2 lively, specific sentences for THIS traveler; explain why the place suits the group, what to look for there and why it's worth it.
- durationMin: realistic time at the place.
- tip: include a concrete practical tip for EVERY anchor (whether you need to buy tickets ahead / book a time slot, the best time to avoid lines, a cable car/pass or a viewpoint).
- price: estimated ticket per person, as a range, in ${o.currency} (0–0 if free); null without a place.
- Never mention a place that isn't in the list. No made-up ratings or opening hours.
- Don't write the hotel's name or mention check-in in the texts: the code handles the lodging.
- Texts in English.
- overview.why: 2 sentences on the logic of the trip. neighborhoods: the neighborhoods chosen in the outline, with the reason. checklist: 3 to 6 practical items specific to the destination and the itinerary (e.g. airport to neighborhood, local transport pass, booking ahead for the chosen anchors).
- overview.essentials: fill in ALL 7 practical prep fields with concrete details for THIS destination, origin, month/weather and itinerary (nothing generic): documents (visa/passport/vaccines/insurance), money (currency, cards, taxes and typical tipping), connectivity (plugs/voltage and SIM/eSIM), gettingAround (airport to neighborhood, public transport/parking/tolls), packing (the right clothes for the real weather and outings), safetyAndEtiquette (real safety precautions and local etiquette), bookings (what to book ahead and how far in advance).`,
    missingProfile: (m: string) => `Missing from the profile: ${m}.`,
    climateDetail: "No month set; the weather is left out.",
    climateLine: (hi: number, lo: number, rain: number, years: string) => `highs ~${hi} °C, lows ~${lo} °C, rain on ${rain}% of days (average ${years})`,
    climateUnknown: "unknown",
    attractionsFound: (n: number, bases: number) => `${n} ${n === 1 ? "attraction" : "attractions"} in ${bases} ${bases === 1 ? "base" : "bases"}`,
    pickedNote: (name: string, base: string) => `${name} in ${base}, picked from the local highlights.`,
    hoursTip: (h: string) => `Hours: ${h}.`,
    dayLeftFree: (n: number) => `Day ${n} was left free: no attractions from the list.`,
    dayTitle: (n: number) => `Day ${n}`,
    removed: (n: number) => `${n} ${n === 1 ? "item not in the list removed" : "items not in the list removed"}.`,
    foodQueryLike: (like: string) => `${like} restaurants`,
    foodQueryVeg: "vegetarian restaurants",
    foodFound: (n: number) => `${n} ${n === 1 ? "place to eat" : "places to eat"} near the attractions.`,
    foodNone: "Couldn't find places to eat near the attractions; meals are left open.",
    foodNoAnchors: "No attractions to search for food near.",
  },
} satisfies Record<Locale, unknown>;

/** Os textos de um idioma. */
export type BuildText = (typeof BUILD_TEXT)[Locale];
