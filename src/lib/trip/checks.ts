import type { Base, TripFrame } from "@/lib/frame/schema";
import { numberFmt } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { haversineM } from "@/lib/tools/places";
import { isCarFree } from "./car-free";
import { parkingStateOf, satisfiesParking } from "./parking";
import type { Day, Trip } from "./schema";
import { effectiveRules, parkingNeed, rulesForBase, type EffectiveRule } from "./traveler-rules";

/**
 * Checagens determinísticas da viagem: puras (sem rede nem I/O), rodam também no navegador.
 * Por isso não importa stays.ts (puxa serpapi, com node:fs) nem frame/rules; o estacionamento vem de ./parking.
 */

export const CHECK_KINDS = ["closedDay", "repeatedPlace", "parking", "breakfast", "minNights", "luggageStop", "transferHours", "carFree", "zigzag"] as const;

export type Finding = {
  id: string;
  check: (typeof CHECK_KINDS)[number];
  severity: "high" | "medium" | "low";
  day?: number;
  baseId?: string;
  placeId?: string;
  message: string;
};

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const same = (a: string, b: string) => fold(a) === fold(b);

export const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export const WEEKDAY = {
  pt: { sun: "domingo", mon: "segunda", tue: "terça", wed: "quarta", thu: "quinta", fri: "sexta", sat: "sábado" },
  en: { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" },
} satisfies Record<Locale, Record<(typeof WEEKDAY_KEYS)[number], string>>;

const TEXT = {
  pt: {
    closedDay: (place: string, weekday: string, day: number) => `${place} fecha ${weekday === "sábado" || weekday === "domingo" ? "aos" : "às"} ${weekday}s, e o dia ${day} cai nesse dia.`,
    repeatedPlace: (place: string, days: number[]) => `${place} aparece em mais de um dia (dias ${days.join(", ")}).`,
    parking: (stay: string, base: string, need: "onsite" | "nearby", car: boolean, none: boolean) =>
      `${stay} (${base}) não tem estacionamento ${
        none ? `no local${need === "nearby" ? " (e nenhum confirmado por perto)" : ""}` : `${need === "onsite" ? "no local " : ""}confirmado`
      }, e ${car ? "você vai de carro" : "você pediu estacionamento"}.`,
    breakfast: (stay: string, base: string) => `${stay} (${base}) não tem café da manhã confirmado, e você pediu café incluso.`,
    minNights: (base: string, nights: number, min: number) => `${base} tem ${nights} ${nights === 1 ? "noite" : "noites"}, e você pediu pelo menos ${min} por base.`,
    luggageStop: (place: string, base: string, day: number) => `No dia ${day} você chega a ${base} de carro com a bagagem e ainda passa em ${place}; você pediu para não parar com mala.`,
    transferHours: (from: string, to: string, hours: string, max: number) => `O trecho ${from} → ${to} leva cerca de ${hours} h, mais que o limite de ${max} h que você pediu.`,
    carFree: (base: string) => `${base} não admite carro (ou não vale a pena), e o carro está ligado nessa base.`,
    zigzag: (km: number, best: number) => `O circuito pelas bases (com a volta à primeira) soma cerca de ${km} km; outra ordem faria cerca de ${best} km.`,
  },
  en: {
    closedDay: (place: string, weekday: string, day: number) => `${place} is closed on ${weekday}s, and day ${day} falls on one.`,
    repeatedPlace: (place: string, days: number[]) => `${place} shows up on more than one day (days ${days.join(", ")}).`,
    parking: (stay: string, base: string, need: "onsite" | "nearby", car: boolean, none: boolean) =>
      `${stay} (${base}) has no ${
        none ? `on-site parking${need === "nearby" ? " (and none confirmed nearby)" : ""}` : `confirmed ${need === "onsite" ? "on-site " : ""}parking`
      }, and ${car ? "you are going by car" : "you asked for parking"}.`,
    breakfast: (stay: string, base: string) => `${stay} (${base}) has no confirmed breakfast, and you asked for breakfast included.`,
    minNights: (base: string, nights: number, min: number) => `${base} has ${nights} ${nights === 1 ? "night" : "nights"}, and you asked for at least ${min} per base.`,
    luggageStop: (place: string, base: string, day: number) => `On day ${day} you arrive in ${base} by car with your luggage and still stop at ${place}; you asked for no stops with luggage.`,
    transferHours: (from: string, to: string, hours: string, max: number) => `The ${from} → ${to} leg takes about ${hours} h, over the ${max} h limit you asked for.`,
    carFree: (base: string) => `${base} is closed to cars (or not worth it), and the car is on for that base.`,
    zigzag: (km: number, best: number) => `The loop through the bases (back to the first one) covers about ${km} km; a different order would cover about ${best} km.`,
  },
} satisfies Record<Locale, unknown>;

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;
const MAX_PERMUTED_BASES = 8;

const idOf = (check: Finding["check"], f: { baseId?: string; day?: number; placeId?: string }) =>
  `${check}:${f.baseId ?? ""}:${f.day ?? ""}:${f.placeId ?? ""}`;

/** Dia da semana ("sun"…"sat") do dia n da viagem; null com data inválida. */
export function weekdayKeyOf(startIso: string, n: number): (typeof WEEKDAY_KEYS)[number] | null {
  const m = startIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return WEEKDAY_KEYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n - 1)).getUTCDay()];
}

/** Circuito fechado: o voo é de ida e volta, então a rota sai da primeira base e volta a ela. */
function loopKm(order: Base[]): number {
  let m = 0;
  for (let i = 0; i < order.length; i++) m += haversineM(order[i], order[(i + 1) % order.length]);
  return m / 1000;
}

/** Menor circuito com a primeira base fixa (as outras em qualquer ordem). */
function shortestLoopKm(bases: Base[]): number {
  let best = Infinity;
  const walk = (left: Base[], acc: Base[]) => {
    if (!left.length) {
      best = Math.min(best, loopKm(acc));
      return;
    }
    left.forEach((b, i) => walk([...left.slice(0, i), ...left.slice(i + 1)], [...acc, b]));
  };
  walk(bases.slice(1), [bases[0]]);
  return best;
}

export function checkTrip(trip: Trip, locale?: Locale): Finding[] {
  const lang: Locale = locale ?? trip.lang ?? "pt";
  const T = TEXT[lang];
  const out: Finding[] = [];
  const push = (f: Omit<Finding, "id">) => out.push({ ...f, id: idOf(f.check, f) });
  const placeName = (id: string) => trip.places.find((p) => p.id === id)?.name ?? id;
  const frame: TripFrame | undefined = trip.frame;

  // Mesmo lugar em mais de um dia
  const daysByPlace = new Map<string, number[]>();
  for (const d of trip.days)
    for (const it of d.items) {
      if (!it.placeId) continue;
      const list = daysByPlace.get(it.placeId) ?? [];
      if (!list.includes(d.n)) list.push(d.n);
      daysByPlace.set(it.placeId, list);
    }
  for (const [placeId, days] of daysByPlace)
    if (days.length > 1) push({ check: "repeatedPlace", severity: "medium", placeId, day: days[1], message: T.repeatedPlace(placeName(placeId), days) });

  if (!frame) return sortFindings(out);

  const rules = effectiveRules(trip.profile, frame);
  const carUse = (id: string) => !!frame.car?.perBase?.[id]?.use;
  const baseOfDay = (d: Day) => frame.bases.find((b) => b.id === d.base);

  // Dia fechado (datas de exemplo têm dia da semana fictício)
  if (!frame.dates.example)
    for (const d of trip.days) {
      const wd = weekdayKeyOf(frame.dates.start, d.n);
      if (!wd) continue;
      const seen = new Set<string>();
      for (const it of d.items) {
        const p = it.placeId ? trip.places.find((x) => x.id === it.placeId) : undefined;
        if (!p || seen.has(p.id) || !p.closedDays?.includes(wd)) continue;
        seen.add(p.id);
        push({ check: "closedDay", severity: "high", day: d.n, placeId: p.id, message: T.closedDay(p.name, WEEKDAY[lang][wd], d.n) });
      }
    }

  for (const base of frame.bases) {
    const stay = base.chosenStay === null ? undefined : base.areas[base.chosenArea]?.stays[base.chosenStay];
    const mine = rulesForBase(rules, base.name);

    // Estacionamento (hotel salvo antes do campo `parking`: vale o que as comodidades dizem)
    const need = parkingNeed(trip.profile, base, carUse(base.id));
    const parking = stay ? parkingStateOf(stay) : undefined;
    if (need && stay && !satisfiesParking({ parking }, need))
      push({ check: "parking", severity: "high", baseId: base.id, message: T.parking(stay.name, base.name, need, carUse(base.id), parking === "none") });

    // Café da manhã
    if (stay && mine.some((r) => r.kind === "breakfast") && stay.breakfast !== true)
      push({ check: "breakfast", severity: "medium", baseId: base.id, message: T.breakfast(stay.name, base.name) });

    // Mínimo de noites
    const mins = mine.filter((r) => r.kind === "minNightsPerBase" && r.value !== undefined).map((r) => r.value as number);
    if (mins.length && base.nights < Math.max(...mins))
      push({ check: "minNights", severity: "medium", baseId: base.id, message: T.minNights(base.name, base.nights, Math.max(...mins)) });

    // Base sem carro
    if (carUse(base.id) && isCarFree(base.name)) push({ check: "carFree", severity: "high", baseId: base.id, message: T.carFree(base.name) });
  }

  // Parada com bagagem: dia de viagem de carro
  for (const d of trip.days) {
    if (d.type !== "travel") continue;
    const base = baseOfDay(d);
    if (!base || !rulesForBase(rules, base.name).some((r) => r.kind === "noLuggageStops")) continue;
    if (!frame.legs.some((l) => l.mode === "car" && same(l.to, base.name))) continue;
    for (const it of d.items) {
      if (!it.placeId || it.role === "meal" || it.slot === "evening") continue;
      push({ check: "luggageStop", severity: "high", day: d.n, baseId: base.id, placeId: it.placeId, message: T.luggageStop(placeName(it.placeId), base.name, d.n) });
    }
  }

  // Trechos longos demais
  for (const leg of frame.legs) {
    if (leg.durationMin === undefined) continue;
    const limits = rules
      .filter((r: EffectiveRule) => r.kind === "maxTransferHours" && r.value !== undefined && (!r.baseName || same(r.baseName, leg.to) || same(r.baseName, leg.from)))
      .map((r) => r.value as number);
    if (!limits.length) continue;
    const max = Math.min(...limits);
    if (leg.durationMin <= max * 60) continue;
    const base = frame.bases.find((b) => same(b.name, leg.to));
    const day = trip.days.find((d) => d.type === "travel" && base && d.base === base.id)?.n;
    push({
      check: "transferHours",
      severity: "medium",
      baseId: base?.id,
      day,
      message: T.transferHours(leg.from, leg.to, numberFmt(lang, { maximumFractionDigits: 1 }).format(leg.durationMin / 60), max),
    });
  }

  // Ziguezague entre bases
  if (frame.bases.length >= 3 && frame.bases.length <= MAX_PERMUTED_BASES) {
    const current = loopKm(frame.bases);
    const best = shortestLoopKm(frame.bases);
    if (current > best * 1.35 && current - best > 50) push({ check: "zigzag", severity: "low", message: T.zigzag(Math.round(current), Math.round(best)) });
  }

  return sortFindings(out);
}

/** Por severidade, depois por dia (sem dia por último); ids repetidos ganham sufixo para continuarem únicos. */
function sortFindings(list: Finding[]): Finding[] {
  const seen = new Map<string, number>();
  const unique = list.map((f) => {
    const n = seen.get(f.id) ?? 0;
    seen.set(f.id, n + 1);
    return n ? { ...f, id: `${f.id}#${n + 1}` } : f;
  });
  return unique
    .map((f, i) => ({ f, i }))
    .sort((a, b) => SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity] || (a.f.day ?? Infinity) - (b.f.day ?? Infinity) || a.i - b.i)
    .map((x) => x.f);
}
