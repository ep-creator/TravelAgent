import { frameDays } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";

/** Máximo de dias de um roteiro. */
export const MAX_DAYS = 14;

export type PlannedDay = { n: number; base: string; type: "travel" | "normal" };

/**
 * Um dia por `frameDays(frame)`, na sequência das noites de cada base:
 * o dia 1 e o primeiro dia de cada base seguinte são de deslocamento (`travel`),
 * e o último também, quando a viagem tem mais de 1 dia (a volta). O resto é `normal`.
 */
export function dayPlan(frame: TripFrame): PlannedDay[] {
  // índice da base de cada dia: as noites em sequência; o dia da volta fica com a última base
  const baseOfDay: number[] = [];
  frame.bases.forEach((b, i) => {
    for (let k = 0; k < b.nights; k++) baseOfDay.push(i);
  });
  baseOfDay.push(frame.bases.length - 1);

  const total = frameDays(frame);
  return baseOfDay.slice(0, total).map((bi, i) => {
    const travel = i === 0 || bi !== baseOfDay[i - 1] || (i === total - 1 && total > 1);
    return { n: i + 1, base: frame.bases[bi]?.id ?? "", type: travel ? "travel" : "normal" };
  });
}
