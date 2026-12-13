import { z } from "zod";

/** Faixa de preço estimada (mínimo–máximo); o código troca as pontas se vierem invertidas. */
export const RangeSchema = z.object({ low: z.number().min(0), high: z.number().min(0) });
export type Range = z.infer<typeof RangeSchema>;

/** Faixa × número (noites, pessoas…), sem arredondar. */
export const times = (r: Range, k: number): Range => ({ low: r.low * k, high: r.high * k });
/** Soma de duas faixas, ponta com ponta. */
export const plus = (a: Range, b: Range): Range => ({ low: a.low + b.low, high: a.high + b.high });
