import { frameDays } from "../budget";
import { fixFramePlan } from "../rules";
import type { TripFrame } from "../schema";
import { addNote, adj, FrameChangeError, type Ctx } from "./context";
import { fixContext, inOrder, mergeLegs, planFromFrame } from "./recheck";

export function removeBase(frame: TripFrame, i: number, c: Ctx): TripFrame {
  if (frame.bases.length === 1) throw new FrameChangeError(adj(frame).onlyBase(frame.bases[i].name));
  // as noites voltam à base anterior (ou à seguinte, se for a primeira)
  const heir = i === 0 ? 1 : i - 1;
  const bases = frame.bases.map((b, k) => (k === heir ? { ...b, nights: b.nights + frame.bases[i].nights } : b)).filter((_, k) => k !== i);
  const removed = frame.bases[i];
  const without: TripFrame = { ...frame, bases };
  const { plan, warnings } = fixFramePlan(planFromFrame(without), fixContext(frame, c.profile, frameDays(frame)));
  const perBase = Object.fromEntries(Object.entries(frame.car.perBase).filter(([id]) => id !== removed.id));
  let notes = frame.notes;
  for (const w of warnings) notes = addNote(notes, w);
  return {
    ...without,
    bases: inOrder(bases, plan.bases.map((p) => p.name), adj(frame)).map((b, k) => ({ ...b, nights: plan.bases[k].nights })),
    legs: mergeLegs(frame, plan.legs),
    car: { perBase },
    notes,
  };
}
