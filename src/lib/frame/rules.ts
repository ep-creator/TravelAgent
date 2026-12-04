import { z } from "zod";
import type { Destination, DestinationKind, TravelerProfile } from "@/lib/profile";
import { IATA_LIST } from "@/lib/sources/flights";
import { haversineM } from "@/lib/tools/places";
import { AREA_MAX_KM } from "@/lib/trip/areas";
import { RangeSchema } from "@/lib/trip/schema";
import type { Locale } from "@/lib/i18n/locale";

export class FrameError extends Error {}

const AreaPlanSchema = z.object({
  name: z.string().describe("Nome real do bairro, como os moradores chamam"),
  latitude: z.number().describe("Latitude aproximada do coração do bairro"),
  longitude: z.number().describe("Longitude aproximada do coração do bairro"),
  why: z.string().describe("Por que se hospedar aqui, em 1 frase"),
});

const BasePlanSchema = z.object({
  name: z.string().describe("Cidade onde o viajante dorme"),
  latitude: z.number(),
  longitude: z.number(),
  nights: z.number().int().describe("Noites nesta base"),
  why: z.string().describe("Por que esta base, em 1 ou 2 frases"),
  anchors: z.array(z.string()).describe("2 a 4 atrações-âncora desta base"),
  dayTrips: z.array(z.string()).describe("Passeios de um dia que saem desta base (podem ficar vazios)"),
  areas: z.array(AreaPlanSchema).describe("2 ou 3 bairros para se hospedar, o melhor primeiro"),
});

const LegPlanSchema = z.object({
  from: z.string(),
  to: z.string(),
  mode: z.enum(["flight", "train", "bus", "car", "ferry"]),
  why: z.string(),
  costPerPerson: RangeSchema.describe("Custo estimado por pessoa (0–0 nos voos de ida e volta)"),
});

/** O que a planejadora devolve; o código confere em `fixFramePlan`. */
export const FramePlanSchema = z.object({
  bases: z.array(BasePlanSchema).min(1),
  legs: z.array(LegPlanSchema).describe("Na ordem: origem → base 1 → … → última base → origem"),
  car: z.array(z.object({ base: z.string(), use: z.boolean(), why: z.string() })).describe("Uma entrada por base"),
  iata: z.object({
    from: z.string().describe("Código IATA do aeroporto de origem (ex.: REC); vários separados por vírgula"),
    to: z.string().describe("Código IATA do aeroporto de chegada (ex.: NRT,HND)"),
  }),
  estimates: z.object({
    flightPerPerson: RangeSchema.describe("Voo de ida e volta por pessoa, se a busca falhar"),
    nightly: RangeSchema.describe("Diária de hospedagem para o grupo todo"),
    foodPerDayPerPerson: RangeSchema,
    localTransportPerDayPerPerson: RangeSchema,
    carPerDay: RangeSchema,
  }),
});
export type FramePlan = z.infer<typeof FramePlanSchema>;

/** Plano conferido: trechos refeitos na ordem das bases; os voos da ida e da volta ficam sem custo (o voo principal cobre). */
export type FixedPlan = Omit<FramePlan, "legs"> & {
  legs: (Omit<FramePlan["legs"][number], "costPerPerson"> & { costPerPerson?: FramePlan["legs"][number]["costPerPerson"] })[];
};

export type FixContext = {
  days: number;
  destination: Destination;
  kind: DestinationKind;
  pacing: TravelerProfile["pacing"];
  youngestChild?: number;
  driving: TravelerProfile["driving"];
  /** Nome da origem nos trechos (padrão: o que a planejadora escreveu). */
  origin?: string;
  /** Idioma dos avisos (que viram notas do esqueleto) e das correções pedidas à planejadora. */
  locale?: Locale;
};

/** Avisos e erros da conferência, por idioma (o português é o de sempre). */
const RULES_TEXT = {
  pt: {
    tooFar: (name: string, km: number, dest: string) => `Tirei a base "${name}": fica a ${km} km de ${dest}, longe demais.`,
    noneClose: (km: number, dest: string, lat: number, lon: number) => `Nenhuma base fica a menos de ${km} km de ${dest} (${lat}, ${lon}).`,
    tooMany: (most: number, dropped: string) => `Planejo até ${most} ${most === 1 ? "base" : "bases"} nesta viagem; tirei ${dropped}.`,
    smallChild: "com criança pequena",
    slow: "no ritmo tranquilo",
    fewNights: (name: string, n: number, reason: string, min: number) => `"${name}" tem ${n} ${n === 1 ? "noite" : "noites"}; ${reason}, o ideal são pelo menos ${min} noites.`,
    noDriving: "Ninguém vai dirigir.",
    origin: "Origem",
    unknownLeg: (from: string, to: string) => `Não sei como ir de ${from} a ${to}; deixei ônibus como estimativa.`,
  },
  en: {
    tooFar: (name: string, km: number, dest: string) => `I dropped the base "${name}": it's ${km} km from ${dest}, too far.`,
    noneClose: (km: number, dest: string, lat: number, lon: number) => `No base is within ${km} km of ${dest} (${lat}, ${lon}).`,
    tooMany: (most: number, dropped: string) => `I plan up to ${most} ${most === 1 ? "base" : "bases"} for this trip; I dropped ${dropped}.`,
    smallChild: "with a small child",
    slow: "at a relaxed pace",
    fewNights: (name: string, n: number, reason: string, min: number) => `"${name}" has ${n} ${n === 1 ? "night" : "nights"}; ${reason}, at least ${min} nights is ideal.`,
    noDriving: "Nobody will drive.",
    origin: "Origin",
    unknownLeg: (from: string, to: string) => `I don't know how to get from ${from} to ${to}; I left a bus as an estimate.`,
  },
} satisfies Record<Locale, unknown>;

const MAX_ANCHORS = 4;
const MAX_BASES = 6;
const MAX_AREAS = 3;
const SMALL_CHILD_AGE = 6;

/** Nome comparável: sem acento, sem maiúsculas, sem espaço nas pontas. */
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
export const same = (a: string, b: string) => fold(a) === fold(b);

/** Noites mínimas por base: criança pequena 3, ritmo tranquilo 2. */
export function minNights(pacing: TravelerProfile["pacing"], youngestChild?: number): number {
  if (youngestChild !== undefined && youngestChild < SMALL_CHILD_AGE) return 3;
  return pacing === "slow" ? 2 : 1;
}

/** Máximo de bases: uma por noite, até 6. */
export function maxBases(days: number): number {
  return Math.min(MAX_BASES, Math.max(1, days - 1));
}

export function carAllowed(driving: TravelerProfile["driving"]): boolean {
  return driving === "yes" || driving === "if-worth";
}

/** Confere o plano: distância das bases, soma das noites, carro, IATA e a ordem dos trechos. */
export function fixFramePlan(plan: FramePlan, ctx: FixContext): { plan: FixedPlan; warnings: string[] } {
  const warnings: string[] = [];
  const T = RULES_TEXT[ctx.locale ?? "pt"];
  const maxKm = AREA_MAX_KM[ctx.kind];

  let bases = plan.bases.filter((b) => {
    const km = Math.round(haversineM(b, ctx.destination) / 1000);
    if (km <= maxKm) return true;
    warnings.push(T.tooFar(b.name, km, ctx.destination.name));
    return false;
  });
  if (!bases.length) {
    throw new FrameError(T.noneClose(maxKm, ctx.destination.name, ctx.destination.latitude, ctx.destination.longitude));
  }

  // noites: a soma é dias − 1; a última base absorve a diferença, sem ficar com menos de 1
  const target = Math.max(1, ctx.days - 1);
  const most = maxBases(ctx.days);
  if (bases.length > most) {
    const dropped = bases.slice(most).map((b) => b.name);
    warnings.push(T.tooMany(most, dropped.join(", ")));
    bases = bases.slice(0, most);
  }
  const nights = bases.map((b) => Math.max(1, Math.round(b.nights)));
  const others = nights.slice(0, -1).reduce((a, n) => a + n, 0);
  nights[nights.length - 1] = Math.max(1, target - others);
  // nem com a última em 1 fecha: as anteriores cedem, de trás para frente
  let excess = nights.reduce((a, n) => a + n, 0) - target;
  for (let i = nights.length - 2; i >= 0 && excess > 0; i--) {
    const cut = Math.min(excess, nights[i] - 1);
    nights[i] -= cut;
    excess -= cut;
  }
  const fixedBases = bases.map((b, i) => ({
    ...b,
    nights: nights[i],
    anchors: b.anchors.slice(0, MAX_ANCHORS),
    areas: (b.areas.length ? b.areas : [{ name: b.name, latitude: b.latitude, longitude: b.longitude, why: "" }]).slice(0, MAX_AREAS),
  }));

  // ritmo: só avisa (a parada de 1 noite com criança pequena é aceita)
  const min = minNights(ctx.pacing, ctx.youngestChild);
  for (const b of fixedBases) {
    const smallChildStop = ctx.youngestChild !== undefined && ctx.youngestChild < SMALL_CHILD_AGE && b.nights === 1;
    if (b.nights < min && !smallChildStop) {
      const reason = min === 3 ? T.smallChild : T.slow;
      warnings.push(T.fewNights(b.name, b.nights, reason, min));
    }
  }

  const driving = carAllowed(ctx.driving);
  const car = fixedBases.map((b) => {
    const said = plan.car.find((c) => same(c.base, b.name));
    if (!driving) return { base: b.name, use: false, why: said?.use ? T.noDriving : said?.why ?? "" };
    return { base: b.name, use: said?.use ?? false, why: said?.why ?? "" };
  });

  // trechos refeitos na ordem: origem → bases → origem, aproveitando os da planejadora
  const origin = ctx.origin ?? plan.legs[0]?.from ?? T.origin;
  const stops = [origin, ...fixedBases.map((b) => b.name), origin];
  const legs: FixedPlan["legs"] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const first = i === 0;
    const last = i === stops.length - 2;
    const from = stops[i];
    const to = stops[i + 1];
    const said = plan.legs.find((l) => {
      if (first) return same(l.to, to);
      // a volta só herda trecho que chega à origem ou que é voo
      if (last) return same(l.from, from) && (same(l.to, origin) || l.mode === "flight");
      return same(l.from, from) && same(l.to, to);
    });
    if (!said && !first && !last) warnings.push(T.unknownLeg(from, to));
    let mode = said?.mode ?? (first || last ? "flight" : "bus");
    if (mode === "car" && !driving) mode = "bus";
    const leg: FixedPlan["legs"][number] = { from, to, mode, why: said?.why ?? "" };
    // o voo da ida e o da volta ficam com o voo principal; trecho interno (até de avião) mantém o custo
    if (said && !((first || last) && mode === "flight")) leg.costPerPerson = said.costPerPerson;
    legs.push(leg);
  }

  const iata = (s: string) => {
    const code = s.replace(/\s+/g, "").toUpperCase();
    return IATA_LIST.test(code) ? code : "";
  };

  return {
    plan: { ...plan, bases: fixedBases, legs, car, iata: { from: iata(plan.iata.from), to: iata(plan.iata.to) } },
    warnings,
  };
}
