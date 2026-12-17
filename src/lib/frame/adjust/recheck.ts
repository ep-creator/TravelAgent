import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { destinationKind, type TravelerProfile } from "@/lib/profile";
import { same } from "@/lib/text";
import type { ADJ } from "../adjust.text";
import { toLeg } from "../build";
import { FrameError, type FixContext, type FixedPlan, type FramePlan } from "../rules";
import type { Base, Leg, TripFrame } from "../schema";
import { adj, FrameChangeError } from "./context";

/** Passar o esqueleto que já existe de novo por `fixFramePlan` e trazer o resultado de volta, sem perder as escolhas. */

/** O plano que corresponde ao frame atual, para passar de novo por `fixFramePlan`. */
export function planFromFrame(frame: TripFrame): FramePlan {
  const zero = { low: 0, high: 0 };
  return {
    bases: frame.bases.map((b) => ({
      name: b.name,
      latitude: b.latitude,
      longitude: b.longitude,
      nights: b.nights,
      why: b.why,
      anchors: b.anchors,
      dayTrips: b.dayTrips,
      areas: b.areas.map((a) => ({ name: a.name, latitude: a.latitude, longitude: a.longitude, why: a.why })),
    })),
    legs: frame.legs.map((l) => ({ from: l.from, to: l.to, mode: l.mode, why: l.why ?? "", costPerPerson: l.costPerPerson ?? zero })),
    car: frame.bases.map((b) => ({ base: b.name, use: frame.car.perBase[b.id]?.use ?? false, why: frame.car.perBase[b.id]?.why ?? "" })),
    iata: frame.iata,
    estimates: { flightPerPerson: zero, ...frame.estimates },
  };
}

export function fixContext(frame: TripFrame, profile: TravelerProfile, days: number): FixContext {
  const dest = profile.destination;
  if (!dest) throw new FrameChangeError(adj(frame).noDestination);
  const ages = frame.people.childrenAges;
  return {
    days,
    destination: dest,
    kind: destinationKind(dest),
    pacing: profile.pacing,
    youngestChild: ages.length ? Math.min(...ages) : undefined,
    driving: profile.driving,
    origin: frame.legs[0]?.from ?? profile.origin,
    locale: localeOrDefault(frame.lang),
  };
}

/** Casa, na ordem, cada nome com a próxima base de mesmo nome: cidade repetida (Tóquio → Quioto → Tóquio) não colide. */
export function inOrder(olds: Base[], names: string[], L: (typeof ADJ)[Locale]): Base[] {
  let at = 0;
  return names.map((name) => {
    const k = olds.findIndex((b, i) => i >= at && same(b.name, name));
    if (k < 0) throw new FrameError(L.lostBase(name));
    at = k + 1;
    return olds[k];
  });
}

/** Trechos conferidos viram trechos do frame; os que já existiam mantêm a duração e a origem do custo. */
export function mergeLegs(frame: TripFrame, legs: FixedPlan["legs"]): Leg[] {
  return legs.map((l) => {
    const old = frame.legs.find((o) => same(o.from, l.from) && same(o.to, l.to) && o.mode === l.mode);
    const leg = toLeg(l, old?.durationMin);
    if (old?.costPerPerson && !l.costPerPerson) leg.costPerPerson = old.costPerPerson;
    return leg;
  });
}
