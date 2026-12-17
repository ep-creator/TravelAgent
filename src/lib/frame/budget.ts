import type { TravelerProfile } from "@/lib/profile";
import type { Source } from "@/lib/sources/serpapi";
import { currencyCode, orderRange } from "@/lib/trip/budget";
import { plus, times, type Range } from "@/lib/trip/range";
import type { TripFrame } from "./schema";

export type FrameBudgetLine = {
  key: "flights" | "legs" | "lodging" | "car" | "food" | "transport";
  label: string;
  range: Range;
  source: Source;
};
export type FrameBudget = {
  lines: FrameBudgetLine[];
  total: Range;
  /** o total contra o orçamento da pessoa; ausente sem orçamento, sem voo ou quando ele está em outra moeda */
  vsBudget?: { status: "under" | "within" | "over"; diff: Range };
  /** partes que não entraram na soma (hoje só o voo, quando a busca não trouxe opção) */
  missing?: "flights"[];
};

/** Com o café incluso a comida do dia custa menos. */
const BREAKFAST_FOOD_FACTOR = 0.85;

const ZERO: Range = { low: 0, high: 0 };
const sum = (rs: Range[]): Range => rs.reduce(plus, ZERO);
/** Origem comum a todas; misturadas, vale a mais fraca (estimate). */
const commonSource = (ss: Source[]): Source =>
  ss.length > 0 && ss.every((s) => s === ss[0]) ? ss[0] : "estimate";

/** Dias da viagem: soma das noites + 1. */
export function frameDays(frame: TripFrame): number {
  return frame.bases.reduce((n, b) => n + b.nights, 0) + 1;
}

export function frameBudget(
  frame: TripFrame,
  profile: TravelerProfile,
): FrameBudget {
  const people = frame.people.adults + frame.people.children;
  const days = frameDays(frame);
  const lines: FrameBudgetLine[] = [];

  // chosen fora do intervalo cai na primeira opção; sem nenhuma, o voo fica de fora e é avisado em `missing`
  const flight =
    frame.flights.options[frame.flights.chosen] ?? frame.flights.options[0];
  if (flight)
    lines.push({
      key: "flights",
      label: "Voo",
      range: orderRange(flight.price),
      source: flight.source,
    });

  const paidLegs = frame.legs.filter((l) => l.costPerPerson);
  if (paidLegs.length) {
    lines.push({
      key: "legs",
      label: "Trechos",
      range: times(
        sum(paidLegs.map((l) => orderRange(l.costPerPerson!))),
        people,
      ),
      source: commonSource(paidLegs.map((l) => l.source)),
    });
  }

  const lodging: Range[] = [];
  const lodgingSources: Source[] = [];
  const food: Range[] = [];
  let carNights = 0;
  frame.bases.forEach((base, i) => {
    const area = base.areas[base.chosenArea];
    const chosen =
      base.chosenStay === null ? undefined : area?.stays[base.chosenStay];
    let nightly: Range;
    let source: Source;
    if (chosen?.nightly) {
      nightly = chosen.nightly;
      source = chosen.source;
    } else {
      const first = area?.stays.find((s) => s.nightly);
      nightly = first?.nightly ?? frame.estimates.nightly;
      source = first ? first.source : "estimate";
    }
    lodging.push(times(orderRange(nightly), base.nights));
    lodgingSources.push(source);

    // a última base também leva o dia da volta
    const baseDays = base.nights + (i === frame.bases.length - 1 ? 1 : 0);
    const perDay = times(
      orderRange(frame.estimates.foodPerDayPerPerson),
      baseDays * people,
    );
    food.push(
      chosen?.breakfast ? times(perDay, BREAKFAST_FOOD_FACTOR) : perDay,
    );

    if (frame.car.perBase[base.id]?.use) carNights += base.nights;
  });
  lines.push({
    key: "lodging",
    label: "Hospedagem",
    range: sum(lodging),
    source: commonSource(lodgingSources),
  });
  if (carNights > 0)
    lines.push({
      key: "car",
      label: "Carro",
      range: times(orderRange(frame.estimates.carPerDay), carNights),
      source: "estimate",
    });
  lines.push({
    key: "food",
    label: "Comida",
    range: sum(food),
    source: "estimate",
  });
  lines.push({
    key: "transport",
    label: "Transporte local",
    range: times(
      orderRange(frame.estimates.localTransportPerDayPerPerson),
      days * people,
    ),
    source: "estimate",
  });

  const rounded = lines.map((l) => ({
    ...l,
    range: { low: Math.round(l.range.low), high: Math.round(l.range.high) },
  }));
  const total = {
    low: Math.round(sum(rounded.map((l) => l.range)).low),
    high: Math.round(sum(rounded.map((l) => l.range)).high),
  };
  const result: FrameBudget = { lines: rounded, total };
  if (!flight) {
    result.missing = ["flights"];
    return result;
  }
  const { amount, currency: said } = profile.budget ?? {};
  // só compara na mesma moeda; sem moeda dita, o valor está na do plano. Não há câmbio: sem comparação é melhor que errada
  const sameCurrency = !said || currencyCode(said) === frame.currency;
  if (amount !== undefined && sameCurrency) {
    if (amount < total.low)
      result.vsBudget = {
        status: "over",
        diff: { low: total.low - amount, high: total.low - amount },
      };
    else if (amount > total.high)
      result.vsBudget = {
        status: "under",
        diff: { low: amount - total.high, high: amount - total.high },
      };
    else
      result.vsBudget = {
        status: "within",
        diff: { low: amount - total.low, high: total.high - amount },
      };
  }
  return result;
}
