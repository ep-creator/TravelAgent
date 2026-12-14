import type { Stay } from "@/lib/sources/stays";
import { same } from "@/lib/text";
import { orderRange } from "@/lib/trip/budget";
import { buildBrief } from "@/lib/trip/build/brief";
import { parkingNeed } from "@/lib/trip/rules/traveler-rules";
import { frameDays } from "../budget";
import { checkInDates, freshId, runPlanner, searchStaysFor, toBase, type StayTarget } from "../build";
import { framePrompt } from "../propose";
import { FrameError } from "../rules";
import type { Base, TripFrame } from "../schema";
import { frameSummary } from "../summary";
import { addNote, adj, FrameChangeError, type Ctx } from "./context";
import { matchBases } from "./match-bases";
import { shiftNights } from "./nights";
import { fixContext, mergeLegs } from "./recheck";
import { parkingFor, searchNotes, staySearch } from "./stays";

/** addBase, cheaper e custom: a planejadora devolve o esqueleto inteiro; as bases existentes preservam estadias e só áreas/bases novas são buscadas. */
export async function replan(
  frame: TripFrame,
  request: string,
  c: Ctx,
  mode: { cheaper?: boolean; custom?: boolean; add?: { name: string; nights: number; afterIndex: number } },
): Promise<TripFrame> {
  const { cheaper = false, custom = false, add } = mode;
  const { profile, opts } = c;
  const days = frameDays(frame);
  const people = frame.people.adults + frame.people.children;
  const fixCtx = fixContext(frame, profile, days);
  const L = adj(frame);
  const prompt = `${framePrompt({
    brief: buildBrief(profile, opts.userTexts, fixCtx.locale, frame),
    profile,
    days,
    people,
    youngestChild: fixCtx.youngestChild,
    currency: frame.currency,
    locale: fixCtx.locale,
  })}

${L.replan(frameSummary(frame, profile), request)}`;
  if (!opts.model) throw new FrameChangeError(L.needsModel);
  const { plan, warnings } = await runPlanner({ model: opts.model, prompt, fixCtx, deadline: c.deadline, signal: opts.signal });
  const planBases = plan.bases.map((p) => ({ ...p }));
  const notesOut: string[] = [];

  const match = matchBases(frame.bases, planBases, add?.name);

  if (add) {
    const j = planBases.findIndex((p, k) => match[k] === undefined && same(p.name, add.name));
    if (j < 0) throw new FrameError(L.missingAdded(add.name));
    // as noites pedidas valem para a base nova; as outras se acomodam como no ajuste de noites
    const target = days - 1;
    const wanted = Math.min(add.nights, target - (planBases.length - 1));
    if (planBases[j].nights !== wanted) {
      const all = shiftNights(planBases.map((p) => p.nights), j, wanted, target);
      planBases.forEach((p, k) => (p.nights = all[k]));
    }
    const afterAt = match.indexOf(add.afterIndex);
    if (afterAt < 0 || j !== afterAt + 1) notesOut.push(L.otherPosition(add.name, frame.bases[add.afterIndex].name));
  }

  const said0 = (p: { name: string }) => plan.car.find((x) => same(x.base, p.name));
  const taken = new Set(frame.bases.map((b) => b.id));
  const checkIns = checkInDates(frame.dates.start, planBases.map((b) => b.nights));
  const fresh: { k: number; areaName?: string; target: StayTarget }[] = [];
  // ids das bases novas, definidos já na busca (a necessidade de estacionamento depende do id)
  const freshIds = new Map<number, string>();
  const bases: (Base | null)[] = planBases.map((p, k) => {
    const old = match[k] === undefined ? undefined : frame.bases[match[k]];
    if (!old) {
      const id = freshId(p.name, taken);
      freshIds.set(k, id);
      const use = plan.car.find((x) => same(x.base, p.name))?.use ?? false;
      fresh.push({ k, target: { city: p.name, area: p.areas[0], checkIn: checkIns[k], nights: p.nights, parking: parkingNeed(c.profile, { id, name: p.name }, use) } });
      return null;
    }
    // a base que já existia mantém nome, id, bairros, estadias e escolhas (mesmo que a planejadora a tenha renomeado)
    let base: Base = { ...old, nights: p.nights };
    if (custom) {
      base = {
        ...base,
        ...(p.anchors.length ? { anchors: p.anchors } : {}),
        dayTrips: p.dayTrips,
      };
      const wantedArea = p.areas[0];
      if (wantedArea) {
        const existingIdx = base.areas.findIndex((a) => same(a.name, wantedArea.name));
        if (existingIdx >= 0) {
          if (existingIdx !== base.chosenArea) {
            if (base.areas[existingIdx].stays.length) {
              base = { ...base, chosenArea: existingIdx, chosenStay: 0 };
            } else {
              fresh.push({ k, areaName: wantedArea.name, target: { city: base.name, area: base.areas[existingIdx], checkIn: checkIns[k], nights: p.nights, parking: parkingFor(frame, base, c, custom && said0(p) ? said0(p)!.use : undefined) } });
              base = { ...base, chosenArea: existingIdx, chosenStay: null };
            }
          }
        } else {
          // novo bairro pedido em ajuste livre: entra na frente e recebe busca de hospedagem
          fresh.push({ k, areaName: wantedArea.name, target: { city: base.name, area: wantedArea, checkIn: checkIns[k], nights: p.nights, parking: parkingFor(frame, base, c, custom && said0(p) ? said0(p)!.use : undefined) } });
          base = {
            ...base,
            areas: [{ ...wantedArea, stays: [] }, ...base.areas],
            chosenArea: 0,
            chosenStay: null,
          };
        }
      }
      return base;
    }
    if (!cheaper) return base;
    // bairro mais barato: se a planejadora pôs na frente um bairro que já existe, ele vira o escolhido
    const area = base.areas.findIndex((a) => same(a.name, p.areas[0]?.name ?? ""));
    if (area >= 0 && area !== base.chosenArea && base.areas[area].stays.length) {
      base.chosenArea = area;
      base.chosenStay = 0;
    }
    // estadia mais barata do bairro escolhido
    const cheapest = cheapestStay(base.areas[base.chosenArea]?.stays ?? []);
    if (cheapest !== null) base.chosenStay = cheapest;
    return base;
  });
  const found = await searchStaysFor(
    fresh.map((f) => f.target),
    staySearch(frame, c),
  );
  const perBase: TripFrame["car"]["perBase"] = {};
  const finalBases = bases.map((b, k) => {
    const p = planBases[k];
    const said = plan.car.find((x) => same(x.base, p.name));
    const f = fresh.findIndex((x) => x.k === k);
    if (b) {
      perBase[b.id] =
        custom && said
          ? { use: said.use, why: said.why }
          : (frame.car.perBase[b.id] ?? { use: said?.use ?? false, why: said?.why ?? "" });
      if (f >= 0) {
        const stays = found.stays[f] ?? [];
        const areas = b.areas.map((a, ai) => (ai === b.chosenArea ? { ...a, stays } : a));
        return { ...b, areas, chosenStay: stays.length ? 0 : null };
      }
      return b;
    }
    const id = freshIds.get(k) ?? freshId(p.name, taken);
    perBase[id] = { use: said?.use ?? false, why: said?.why ?? "" };
    return toBase(p, id, [found.stays[f] ?? []]);
  });

  // os trechos conferidos seguem origem → bases → origem: os nomes vêm das bases finais (renomeadas de volta)
  const origin = plan.legs[0]?.from ?? fixCtx.origin ?? "Origem";
  const stops = [origin, ...finalBases.map((b) => b.name), origin];
  const legs = plan.legs.map((l, k) => ({ ...l, from: stops[k] ?? l.from, to: stops[k + 1] ?? l.to }));

  let next: TripFrame = { ...frame, bases: finalBases, legs: mergeLegs(frame, legs), car: { perBase } };
  if (cheaper) {
    const options = frame.flights.options;
    const cheapestFlight = options.reduce((m, o, k) => (orderRange(o.price).low < orderRange(options[m].price).low ? k : m), options[frame.flights.chosen] ? frame.flights.chosen : 0);
    if (options.length) next = { ...next, flights: { ...frame.flights, chosen: cheapestFlight } };
  }
  let notes = searchNotes(frame, frame.notes, found);
  for (const w of [...warnings, ...notesOut]) notes = addNote(notes, w);
  return { ...next, notes };
}

/** Índice da estadia com a menor diária (null se nenhuma tem preço). */
function cheapestStay(stays: Stay[]): number | null {
  let best: number | null = null;
  let low = Infinity;
  for (const [k, s] of stays.entries()) {
    if (s.nightly && orderRange(s.nightly).low < low) {
      low = orderRange(s.nightly).low;
      best = k;
    }
  }
  return best;
}
