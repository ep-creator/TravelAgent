import type { Locale } from "@/lib/i18n/locale";

/** Começo dos avisos de "deixar mais barato": diz a que pedido respondem e deixa trocá-los no pedido seguinte. */
const CHEAPER = { pt: "Deixar mais barato:", en: "Making it cheaper:" } satisfies Record<Locale, string>;

export const isCheaperNote = (n: string) => Object.values(CHEAPER).some((p) => n.startsWith(p));

/** O que o ajuste diz (à agente, à planejadora e nas notas), no idioma do esqueleto. */
export const ADJ = {
  pt: {
    flightLabel: { cheapest: "mais barato", best: "melhor" },
    night: ["noite", "noites"] as const,
    none: "nenhum",
    noneOption: "nenhuma",
    noStaysYet: "nenhuma ainda; escolha o bairro para eu buscar",
    cheaper: "Deixe a viagem mais barata: proponha cortes concretos: menos noites em bases caras, bairros mais baratos, voo com escala. Se trocar de bairro numa cidade, ponha o bairro mais barato em primeiro na lista dela.",
    cheaperNote: {
      notSearched: (area: string, city: string) => `${CHEAPER.pt} não deu para buscar hospedagem em ${area} (${city}) agora; não troquei o bairro.`,
      noStays: (area: string, city: string) => `${CHEAPER.pt} não consegui achar hospedagem em ${area} (${city}); não troquei o bairro.`,
      noPrice: (area: string, city: string) => `${CHEAPER.pt} não achei preço confirmado em ${area} (${city}); não troquei o bairro.`,
      notCheaper: (area: string, city: string) => `${CHEAPER.pt} a hospedagem em ${area} (${city}) não saiu mais barata que a de agora; não troquei o bairro.`,
      rule: (area: string, city: string, rule: string) => `${CHEAPER.pt} em ${area} (${city}), o que é mais barato não tem confirmação de que cumpre a sua regra “${rule}”; não escolhi.`,
    },
    noDriving: "A pessoa disse que ninguém vai dirigir; confirme antes de pôr carro.",
    noBase: (ref: string, bases: string) => `Não achei a base '${ref}'. Bases: ${bases}.`,
    noArea: (name: string, base: string, areas: string) => `Não achei o bairro ${name} em ${base}. Bairros: ${areas}.`,
    onlyBaseNights: (base: string, nights: string) => `${base} é a única base e fica com as ${nights} da viagem; para mudar, mude as datas.`,
    maxNights: (base: string, nights: string, days: number) => `${base} pode ter no máximo ${nights} nesta viagem de ${days} dias; para mais, mude as datas ou tire uma base.`,
    needsModel: "Esta mudança precisa da planejadora (IA) e ela não está disponível agora.",
    noDestination: "Falta o destino no perfil; sem ele não dá para conferir as bases.",
    lostBase: (name: string) => `Perdi a base ${name} ao conferir o esqueleto; tente de novo.`,
    noStay: (ref: string, area: string, base: string, valid: string) => `Não achei a estadia ${ref} em ${area} (${base}). Estadias: ${valid}.`,
    noFlight: (ref: string, valid: string) => `Não achei a opção de voo ${ref}. Opções: ${valid}.`,
    badDate: (d: string) => `A data ${d} não existe; use AAAA-MM-DD.`,
    badRange: (a: string, b: string) => `Datas inválidas: ${a} a ${b}. A volta precisa ser no mesmo dia ou depois da ida.`,
    past: (a: string, today: string) => `A ida (${a}) já passou; escolha uma data a partir de hoje (${today}).`,
    onlyBase: (base: string) => `${base} é a única base; não dá para tirar. Para trocar de cidade, acrescente outra base antes.`,
    replan: (summary: string, request: string) => `Já existe um esqueleto desta viagem:
${summary}

Pedido da pessoa: ${request}
Devolva o esqueleto COMPLETO com o pedido aplicado. Mantenha as bases, os bairros e os trechos que o pedido não muda, com os mesmos nomes.`,
    missingAdded: (name: string) => `A planejadora não incluiu ${name}; tente de novo.`,
    otherPosition: (name: string, after: string) => `${name} ficou em outra posição, não logo depois de ${after}.`,
    carAsked: "A pessoa pediu carro aqui.",
    carDeclined: "A pessoa preferiu sem carro.",
    baseExists: (name: string, bases: string) => `Já existe a base '${name}'. Bases: ${bases}.`,
    addBase: (name: string, nights: string, after: string) =>
      `Acrescente a base ${name} com ${nights}, logo depois de ${after}. Tire as noites das outras bases para a soma continuar fechando.`,
  },
  en: {
    flightLabel: { cheapest: "cheapest", best: "best" },
    night: ["night", "nights"] as const,
    none: "none",
    noneOption: "none",
    noStaysYet: "none yet; choose the neighborhood so I can search",
    cheaper: "Make the trip cheaper: propose concrete cuts: fewer nights at expensive bases, cheaper neighborhoods, a flight with a layover. If you switch neighborhoods in a city, put the cheapest one first in its list.",
    cheaperNote: {
      notSearched: (area: string, city: string) => `${CHEAPER.en} I couldn't search for lodging in ${area} (${city}) right now; I didn't switch neighborhoods.`,
      noStays: (area: string, city: string) => `${CHEAPER.en} I couldn't find lodging in ${area} (${city}); I didn't switch neighborhoods.`,
      noPrice: (area: string, city: string) => `${CHEAPER.en} I found no confirmed price in ${area} (${city}); I didn't switch neighborhoods.`,
      notCheaper: (area: string, city: string) => `${CHEAPER.en} lodging in ${area} (${city}) didn't come out cheaper than the current one; I didn't switch neighborhoods.`,
      rule: (area: string, city: string, rule: string) => `${CHEAPER.en} in ${area} (${city}), what is cheaper isn't confirmed to meet your rule “${rule}”; I didn't choose it.`,
    },
    noDriving: "The person said nobody will drive; confirm before adding a car.",
    noBase: (ref: string, bases: string) => `Couldn't find the base '${ref}'. Bases: ${bases}.`,
    noArea: (name: string, base: string, areas: string) => `Couldn't find the neighborhood ${name} in ${base}. Neighborhoods: ${areas}.`,
    onlyBaseNights: (base: string, nights: string) => `${base} is the only base and keeps the trip's ${nights}; to change that, change the dates.`,
    maxNights: (base: string, nights: string, days: number) => `${base} can have at most ${nights} on this ${days}-day trip; for more, change the dates or remove a base.`,
    needsModel: "This change needs the planner (AI) and it isn't available right now.",
    noDestination: "The profile has no destination; without it the bases can't be checked.",
    lostBase: (name: string) => `I lost the base ${name} while checking the trip outline; try again.`,
    noStay: (ref: string, area: string, base: string, valid: string) => `Couldn't find the stay ${ref} in ${area} (${base}). Stays: ${valid}.`,
    noFlight: (ref: string, valid: string) => `Couldn't find the flight option ${ref}. Options: ${valid}.`,
    badDate: (d: string) => `The date ${d} doesn't exist; use YYYY-MM-DD.`,
    badRange: (a: string, b: string) => `Invalid dates: ${a} to ${b}. The return must be on the same day as the departure or later.`,
    past: (a: string, today: string) => `The departure (${a}) has already passed; pick a date from today (${today}) on.`,
    onlyBase: (base: string) => `${base} is the only base; it can't be removed. To switch cities, add another base first.`,
    replan: (summary: string, request: string) => `A trip outline for this trip already exists:
${summary}

The person's request: ${request}
Return the COMPLETE outline with the request applied. Keep the bases, neighborhoods and legs the request doesn't change, with the same names.`,
    missingAdded: (name: string) => `The planner didn't include ${name}; try again.`,
    otherPosition: (name: string, after: string) => `${name} ended up in a different position, not right after ${after}.`,
    carAsked: "The person asked for a car here.",
    carDeclined: "The person preferred no car.",
    baseExists: (name: string, bases: string) => `The base '${name}' already exists. Bases: ${bases}.`,
    addBase: (name: string, nights: string, after: string) =>
      `Add the base ${name} with ${nights}, right after ${after}. Take the nights from the other bases so the total still adds up.`,
  },
} satisfies Record<Locale, unknown>;
