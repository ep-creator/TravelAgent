import { z } from "zod";
import { DayNum, ItemIdx, TripEditSchema } from "../edit";

/** Catálogo das operações que mudam uma viagem salva. Uma chamada leva uma lista delas, aplicada como lote atômico. */
export const TripOpSchema = z.discriminatedUnion("kind", [
  ...TripEditSchema.options,
  z.object({
    kind: z.literal("swapStop"),
    day: DayNum,
    index: ItemIdx,
    placeId: z.string().max(80),
    why: z.string().max(400).default(""),
    tip: z.string().max(300).optional(),
    durationMin: z.number().int().min(10).max(480).optional(),
  }),
  z.object({
    kind: z.literal("refineDays"),
    day: DayNum.optional(),
    instruction: z.string().trim().min(2).max(400),
  }),
  // operações de esqueleto: Task 4
]);

export type TripOp = z.infer<typeof TripOpSchema>;

/** Rótulo curto (no idioma da viagem) do que uma operação fez. */
export type OpChange = { kind: TripOp["kind"]; label: string };

export class TripOpError extends Error {}

/** Operações que usam IA ou busca (lentas): a rota as trata com progresso. A Task 4 completa a lista. */
export const LONG_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["refineDays"]);
