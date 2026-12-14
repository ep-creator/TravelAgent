import { frameDays } from "../budget";
import type { TripFrame } from "../schema";
import { adj, FrameChangeError, plural } from "./context";

/** Noites da base `i` viram `nights`; a diferença sai (ou entra) na última outra base, e as anteriores cedem se ela chegar a 1. */
export function setNights(frame: TripFrame, i: number, nights: number): TripFrame {
  const target = frameDays(frame) - 1;
  const others = frame.bases.length - 1;
  const max = target - others;
  if (nights > max || (others === 0 && nights !== target)) {
    const base = frame.bases[i].name;
    const L = adj(frame);
    throw new FrameChangeError(
      others === 0
        ? L.onlyBaseNights(base, plural(target, L.night[0], L.night[1]))
        : L.maxNights(base, plural(max, L.night[0], L.night[1]), frameDays(frame)),
    );
  }
  const all = shiftNights(frame.bases.map((b) => b.nights), i, nights, target);
  return { ...frame, bases: frame.bases.map((b, k) => ({ ...b, nights: all[k] })) };
}

/** A posição `i` fica com `value`; a diferença sai (ou entra) na última outra posição, e as anteriores cedem até 1. */
export function shiftNights(nights: number[], i: number, value: number, target: number): number[] {
  const all = [...nights];
  all[i] = value;
  let diff = all.reduce((a, n) => a + n, 0) - target;
  for (let k = all.length - 1; k >= 0 && diff !== 0; k--) {
    if (k === i) continue;
    const next = Math.max(1, all[k] - diff);
    diff -= all[k] - next;
    all[k] = next;
  }
  return all;
}
