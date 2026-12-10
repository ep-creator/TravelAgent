import type { Locale } from "@/lib/i18n/locale";

export type PromptArgs = {
  name: string;
  nights: number;
  prev: string;
  next: string;
  currency: string;
  carRule: string;
  brief: string;
};

export const SINGLE_BASE_TEXT = {
  pt: {
    plannerTimeout: "A planejadora demorou demais; tente de novo.",
    alreadyBase: (name: string) => `"${name}" já é uma base da viagem.`,
    badPosition: (at: number, max: number) => `Posição ${at} inválida; use de 0 a ${max}.`,
    tooMany: (max: number) => `Esta viagem já está com o máximo de ${max} ${max === 1 ? "base" : "bases"}.`,
    prompt: (o: PromptArgs) => `Planeje APENAS a base "${o.name}" (${o.nights} ${o.nights === 1 ? "noite" : "noites"}) para entrar na rota entre ${o.prev} e ${o.next}.

Dossiê do viajante (com o esqueleto atual da viagem):
${o.brief || "(sem detalhes além do destino)"}

Regras:
- name: nome oficial em português da cidade ("${o.name}"), com as coordenadas reais dela.
- anchors: 2 a 4 atrações principais de ${o.name}.
- dayTrips: bate-voltas que saem de ${o.name} (pode ficar vazio).
- areas: 2 ou 3 bairros reais para se hospedar em ${o.name}, o melhor primeiro, com coordenadas e motivo curto.
- ${o.carRule}
- legIn: trecho ${o.prev} → ${o.name} (custo estimado por pessoa em ${o.currency}; 0–0 se for voo de ida do aeroporto de origem).
- legOut: trecho ${o.name} → ${o.next} (custo estimado por pessoa em ${o.currency}; 0–0 se for voo de volta ao aeroporto de origem).
Textos curtos em português do Brasil.`,
    carYes: (driving: string) => `car: decida se vale alugar carro nesta base (motorista: ${driving}) e explique em "why".`,
    carNo: "car: ninguém vai dirigir (use: false; legIn e legOut não podem usar mode: car).",
  },
  en: {
    plannerTimeout: "The planner took too long; try again.",
    alreadyBase: (name: string) => `"${name}" is already a base on this trip.`,
    badPosition: (at: number, max: number) => `Position ${at} is invalid; use 0 to ${max}.`,
    tooMany: (max: number) => `This trip already has the maximum of ${max} ${max === 1 ? "base" : "bases"}.`,
    prompt: (o: PromptArgs) => `Plan ONLY the base "${o.name}" (${o.nights} ${o.nights === 1 ? "night" : "nights"}) to place on the route between ${o.prev} and ${o.next}.

Traveler dossier (with the trip's current outline):
${o.brief || "(no details beyond the destination)"}

Rules:
- name: city name in English ("${o.name}"), with its real coordinates.
- anchors: 2 to 4 main attractions in ${o.name}.
- dayTrips: day trips that leave from ${o.name} (can be empty).
- areas: 2 or 3 real neighborhoods to stay in ${o.name}, best first, with coordinates and a short reason.
- ${o.carRule}
- legIn: leg ${o.prev} → ${o.name} (estimated cost per person in ${o.currency}; 0–0 if it's the outbound flight from the origin airport).
- legOut: leg ${o.name} → ${o.next} (estimated cost per person in ${o.currency}; 0–0 if it's the return flight to the origin airport).
Short texts in English.`,
    carYes: (driving: string) => `car: decide whether renting a car is worth it at this base (driver: ${driving}) and explain in "why".`,
    carNo: "car: nobody will drive (use: false; legIn and legOut cannot use mode: car).",
  },
} satisfies Record<Locale, unknown>;
