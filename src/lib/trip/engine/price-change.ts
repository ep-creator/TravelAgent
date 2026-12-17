import { frameBudget } from "@/lib/frame/budget";
import type { Base, Leg, TripFrame } from "@/lib/frame/schema";
import { same } from "@/lib/text";
import { estimateBudget } from "../budget";
import { chosenOf } from "../display/dayview";
import type { Range } from "../range";
import type { Trip } from "../schema";

/** O que aconteceu com o preço da viagem: baixou, não baixou (igual ou maior) ou não dá para afirmar. */
export type PriceChange = "lower" | "notLower" | "unknown";

/** Baixou = nenhuma ponta da faixa subiu e ao menos uma desceu. Uma ponta para cada lado não prova nada. */
function compare(before: Range, after: Range): PriceChange {
  if (after.low >= before.low && after.high >= before.high) return "notLower";
  return after.low <= before.low && after.high <= before.high ? "lower" : "unknown";
}

/** O que a hospedagem de uma base custa, e se o preço é de verdade (do Google), não a estimativa que cobre a falta dele. */
function lodgingOf(base: Base | undefined) {
  const stay = base && chosenOf(base).stay;
  return { key: JSON.stringify([base?.nights ?? 0, stay?.nightly, stay?.source]), priced: !base?.nights || (!!stay?.nightly && stay.source === "google") };
}

const flightOf = (f: TripFrame) => f.flights.options[f.flights.chosen] ?? f.flights.options[0];
const sameLeg = (a: Leg, b: Leg) => same(a.from, b.from) && same(a.to, b.to) && a.mode === b.mode;

/** Se tudo o que mudou tem preço dos dois lados; o que ficou igual pode estar sem preço: pesa o mesmo nos dois. */
function comparable(before: TripFrame, after: TripFrame): boolean {
  if (before.currency !== after.currency) return false;

  const a = flightOf(before);
  const b = flightOf(after);
  if (!a !== !b) return false;
  if (a && b && JSON.stringify(a.price) !== JSON.stringify(b.price) && (a.source !== "google" || b.source !== "google")) return false;

  for (const id of new Set([...before.bases, ...after.bases].map((x) => x.id))) {
    const [old, now] = [before, after].map((f) => lodgingOf(f.bases.find((x) => x.id === id)));
    if (old.key !== now.key && !(old.priced && now.priced)) return false;
  }

  // o voo da ida e o da volta não têm preço no trecho: ele está no voo principal
  const unpriced = (f: TripFrame, other: TripFrame) =>
    f.legs.some((l, i) => !l.costPerPerson?.high && !(l.mode === "flight" && (i === 0 || i === f.legs.length - 1)) && !other.legs.some((o) => sameLeg(o, l)));
  return !unpriced(before, after) && !unpriced(after, before);
}

/**
 * Se a viagem ficou mais barata, com as contas que o app já faz. Só afirma quando as duas concordam: a do plano (voo,
 * trechos, hospedagem, carro, comida e transporte) e o total da tela, que soma os passeios. Na primeira, o trecho que
 * continua igual vale o preço de antes: uma estimativa nova da IA para o mesmo trecho não é preço que baixou.
 */
export function priceChange(before: Trip, after: Trip): PriceChange {
  if (!before.frame || !after.frame || !comparable(before.frame, after.frame)) return "unknown";
  const oldLegs = before.frame.legs;
  const legs = after.frame.legs.map((l) => ({ ...l, costPerPerson: (oldLegs.find((o) => sameLeg(o, l)) ?? l).costPerPerson }));
  const plan = compare(frameBudget(before.frame, before.profile).total, frameBudget({ ...after.frame, legs }, after.profile).total);
  const total = compare(estimateBudget(before)!.total, estimateBudget(after)!.total);
  return plan === total ? plan : "unknown";
}
