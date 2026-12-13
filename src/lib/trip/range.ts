import { z } from "zod";

/** Faixa de preço estimada (mínimo–máximo); o código troca as pontas se vierem invertidas. */
export const RangeSchema = z.object({ low: z.number().min(0), high: z.number().min(0) });
export type Range = z.infer<typeof RangeSchema>;

/** Faixa × número (noites, pessoas…), sem arredondar. */
export const times = (r: Range, k: number): Range => ({ low: r.low * k, high: r.high * k });
/** Soma de duas faixas, ponta com ponta. */
export const plus = (a: Range, b: Range): Range => ({ low: a.low + b.low, high: a.high + b.high });
/** A parte de cada pessoa numa faixa do grupo todo, arredondada. */
export const perPerson = (r: Range, people: number): Range => {
  const share = (n: number) => Math.round(n / Math.max(1, people));
  return { low: share(r.low), high: share(r.high) };
};
