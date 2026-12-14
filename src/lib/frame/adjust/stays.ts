import { localeOrDefault } from "@/lib/i18n/locale";
import { parkingNeed } from "@/lib/trip/rules/traveler-rules";
import { checkInDates, FRAME_NOTES, searchStaysFor, type StaySearch, type StayTarget } from "../build";
import type { TripFrame } from "../schema";
import { addNote, adj, type Ctx } from "./context";
import { areaIndex, withBase } from "./pick";

/** O estacionamento que a base exige, com o carro que o esqueleto prevê para ela. */
export function parkingFor(frame: TripFrame, base: { id: string; name: string }, c: Ctx, carUse = frame.car.perBase[base.id]?.use ?? false) {
  return parkingNeed(c.profile, base, carUse);
}

export function staySearch(frame: TripFrame, c: Ctx, type = c.profile.lodging?.type ?? "hotel"): StaySearch {
  return {
    people: frame.people,
    type,
    breakfast: c.profile.lodging?.breakfast,
    currency: frame.currency,
    targetNightly: frame.estimates.nightly,
    deadline: c.deadline,
    serp: c.serp,
  };
}

/** Nota da cota ou do teto de buscas, quando a busca bateu nele. */
export function searchNotes(frame: TripFrame, notes: string[], r: { quotaHit: boolean; limitHit: boolean; skipped: string[] }): string[] {
  const N = FRAME_NOTES[localeOrDefault(frame.lang)];
  let out = notes;
  if (r.quotaHit) out = addNote(out, N.quota);
  else if (r.limitHit) out = addNote(out, N.limit);
  if (r.skipped.length) out = addNote(out, N.skipped(r.skipped.join(", ")));
  return out;
}

/** Refaz a hospedagem do bairro escolhido de cada base (os outros bairros ficam vazios, para buscar quando escolhidos). */
export async function researchChosenAreas(frame: TripFrame, c: Ctx, type?: StaySearch["type"]): Promise<TripFrame> {
  const checkIns = checkInDates(frame.dates.start, frame.bases.map((b) => b.nights));
  // base sem bairro (não deveria acontecer) fica de fora da busca
  const searched = frame.bases.map((b, i) => i).filter((i) => frame.bases[i].areas[frame.bases[i].chosenArea]);
  const targets: StayTarget[] = searched.map((i) => {
    const b = frame.bases[i];
    return { city: b.name, area: b.areas[b.chosenArea], checkIn: checkIns[i], nights: b.nights, parking: parkingFor(frame, b, c) };
  });
  const found = await searchStaysFor(targets, staySearch(frame, c, type));
  const bases = frame.bases.map((b, i) => {
    const at = searched.indexOf(i);
    if (at < 0) return b;
    const stays = found.stays[at] ?? [];
    return { ...b, areas: b.areas.map((a, ai) => ({ ...a, stays: ai === b.chosenArea ? stays : [] })), chosenStay: stays.length ? 0 : null };
  });
  return { ...frame, bases, notes: searchNotes(frame, frame.notes, found) };
}

export async function chooseArea(frame: TripFrame, i: number, ref: number | string, c: Ctx): Promise<TripFrame> {
  const base = frame.bases[i];
  const area = areaIndex(base, ref, adj(frame));
  if (base.areas[area].stays.length) {
    // o bairro que já está escolhido mantém a estadia escolhida
    if (area === base.chosenArea) return frame;
    return withBase(frame, i, { chosenArea: area, chosenStay: 0 });
  }
  const checkIn = checkInDates(frame.dates.start, frame.bases.map((b) => b.nights))[i];
  const found = await searchStaysFor([{ city: base.name, area: base.areas[area], checkIn, nights: base.nights, parking: parkingFor(frame, base, c) }], staySearch(frame, c));
  const stays = found.stays[0] ?? [];
  const next = withBase(frame, i, {
    areas: base.areas.map((a, ai) => (ai === area ? { ...a, stays } : a)),
    chosenArea: area,
    chosenStay: stays.length ? 0 : null,
  });
  return { ...next, notes: searchNotes(frame, frame.notes, found) };
}
