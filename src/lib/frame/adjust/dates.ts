import { localeOrDefault } from "@/lib/i18n/locale";
import { orderRange } from "@/lib/trip/budget";
import { MAX_DAYS } from "@/lib/trip/days";
import type { Range } from "@/lib/trip/schema";
import { addDays, buildFlights, daysBetween, FRAME_NOTES, isExampleNote } from "../build";
import { fixFramePlan } from "../rules";
import type { TripFrame } from "../schema";
import { addNote, adj, FrameChangeError, type Ctx } from "./context";
import { fixContext, inOrder, mergeLegs, planFromFrame } from "./recheck";
import { researchChosenAreas } from "./stays";

/** Voo de reserva por pessoa, a partir do preço que o frame já tem. */
function flightFallback(frame: TripFrame): Range {
  const option = frame.flights.options[frame.flights.chosen] ?? frame.flights.options[0];
  const n = Math.max(1, frame.people.adults + frame.people.children);
  const price = option ? orderRange(option.price) : { low: 0, high: 0 };
  return { low: Math.round(price.low / n), high: Math.round(price.high / n) };
}

/** Data AAAA-MM-DD que existe no calendário (2026-02-31 não). */
const realDate = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && addDays(d, 0) === d;

export async function changeDates(frame: TripFrame, start: string, end: string, c: Ctx): Promise<TripFrame> {
  const L = adj(frame);
  const N = FRAME_NOTES[localeOrDefault(frame.lang)];
  for (const d of [start, end]) {
    if (!realDate(d)) throw new FrameChangeError(L.badDate(d));
  }
  if (end < start) throw new FrameChangeError(L.badRange(start, end));
  const today = (c.opts.now ?? new Date()).toISOString().slice(0, 10);
  if (start < today) throw new FrameChangeError(L.past(start, today));
  const asked = daysBetween(start, end);
  const days = Math.min(asked, MAX_DAYS);
  const lastDay = addDays(start, days - 1);
  // as noites passam pela conferência: a última base absorve a diferença
  const { plan, warnings } = fixFramePlan(planFromFrame(frame), fixContext(frame, c.profile, days));
  const kept = inOrder(frame.bases, plan.bases.map((p) => p.name), L);
  const ids = new Set(kept.map((b) => b.id));
  let next: TripFrame = {
    ...frame,
    dates: { start, end: lastDay, example: false },
    bases: kept.map((b, k) => ({ ...b, nights: plan.bases[k].nights })),
    // viagem mais curta pode perder bases: os trechos e o carro acompanham
    legs: kept.length === frame.bases.length ? frame.legs : mergeLegs(frame, plan.legs),
    car: { perBase: Object.fromEntries(Object.entries(frame.car.perBase).filter(([id]) => ids.has(id))) },
    notes: frame.notes.filter((n) => !isExampleNote(n)),
  };
  for (const w of warnings) next.notes = addNote(next.notes, w);
  if (asked > MAX_DAYS) next.notes = addNote(next.notes, N.maxDays(asked));

  const prefer = frame.flights.options[frame.flights.chosen]?.label;
  const flights = await buildFlights(
    { iata: frame.iata, start, end: lastDay, people: frame.people, currency: frame.currency, fallbackPerPerson: flightFallback(frame), prefer },
    c.serp,
  );
  next = await researchChosenAreas({ ...next, flights }, c);
  if (flights.note) next.notes = addNote(next.notes, N.quota);
  return next;
}
