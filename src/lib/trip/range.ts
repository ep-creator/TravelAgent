import { z } from "zod";

/** Faixa de preço estimada (mínimo–máximo); o código troca as pontas se vierem invertidas. */
export const RangeSchema = z.object({ low: z.number().min(0), high: z.number().min(0) });
export type Range = z.infer<typeof RangeSchema>;
