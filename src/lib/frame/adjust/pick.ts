import { same } from "@/lib/text";
import type { Range } from "@/lib/trip/schema";
import type { ADJ } from "../adjust.text";
import type { Base, TripFrame } from "../schema";
import type { Locale } from "@/lib/i18n/locale";
import { adj, FrameChangeError } from "./context";

/** Achar e escolher o que já está no esqueleto: base, bairro, estadia e voo. Sem busca e sem modelo. */

const money = (r: Range) => (r.low === r.high ? `${r.low}` : `${r.low}–${r.high}`);
const listed = (items: string[], none: string) => (items.length ? items.map((s, i) => `${i} ${s}`).join(", ") : none);

export function baseIndex(frame: TripFrame, ref: string): number {
  const i = frame.bases.findIndex((b) => b.id === ref || same(b.id, ref) || same(b.name, ref));
  if (i < 0) throw new FrameChangeError(adj(frame).noBase(ref, frame.bases.map((b) => b.name).join(", ")));
  return i;
}

/** Índice do bairro pelo índice ou pelo nome; inexistente → FrameChangeError com os bairros. */
export function areaIndex(base: Base, ref: number | string, L: (typeof ADJ)[Locale]): number {
  const i = typeof ref === "number" ? ref : base.areas.findIndex((a) => same(a.name, ref));
  if (!base.areas[i]) {
    const name = typeof ref === "number" ? `${ref}` : `'${ref}'`;
    throw new FrameChangeError(L.noArea(name, base.name, listed(base.areas.map((a) => a.name), L.none)));
  }
  return i;
}

/** Troca a base `i` (cópia rasa do frame e das bases). */
export const withBase = (frame: TripFrame, i: number, patch: Partial<Base>): TripFrame => ({
  ...frame,
  bases: frame.bases.map((b, k) => (k === i ? { ...b, ...patch } : b)),
});

export function chooseStay(frame: TripFrame, i: number, areaRef: number | string, stayRef: number | string): TripFrame {
  const base = frame.bases[i];
  const L = adj(frame);
  const area = areaIndex(base, areaRef, L);
  const stays = base.areas[area].stays;
  const stay = typeof stayRef === "number" ? stayRef : stays.findIndex((s) => same(s.name, stayRef));
  if (!stays[stay]) {
    const valid = listed(
      stays.map((s) => s.name),
      L.noStaysYet,
    );
    throw new FrameChangeError(L.noStay(typeof stayRef === "number" ? `${stayRef}` : `'${stayRef}'`, base.areas[area].name, base.name, valid));
  }
  return withBase(frame, i, { chosenArea: area, chosenStay: stay });
}

export function chooseFlight(frame: TripFrame, option: number | "cheapest" | "best"): TripFrame {
  const options = frame.flights.options;
  const index = typeof option === "number" ? option : options.findIndex((o) => o.label === option);
  if (!options[index]) {
    const L = adj(frame);
    const valid = options.map((o, k) => `${k} ${L.flightLabel[o.label]} (${money(o.price)} ${frame.currency})`).join(", ") || L.noneOption;
    throw new FrameChangeError(L.noFlight(typeof option === "number" ? `${option}` : L.flightLabel[option], valid));
  }
  return { ...frame, flights: { ...frame.flights, chosen: index } };
}
