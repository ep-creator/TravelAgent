import { z } from "zod";
import { LodgingType } from "@/lib/profile";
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
  // operações de esqueleto: base é id ou nome; bairro e hotel, índice ou nome
  z.object({ kind: z.literal("setHotel"), base: z.string().min(1), area: z.union([z.number().int().min(0), z.string().min(1)]), stay: z.union([z.number().int().min(0), z.string().min(1)]) }),
  z.object({ kind: z.literal("setArea"), base: z.string().min(1), area: z.union([z.number().int().min(0), z.string().min(1)]) }),
  z.object({ kind: z.literal("setCar"), base: z.string().min(1), use: z.boolean() }),
  z.object({ kind: z.literal("setFlight"), option: z.union([z.number().int().min(0), z.enum(["cheapest", "best"])]) }),
  z.object({ kind: z.literal("setStayType"), type: LodgingType }),
  z.object({ kind: z.literal("pinHotel"), base: z.string().min(1), name: z.string().trim().min(2).max(120) }),
]);

export type TripOp = z.infer<typeof TripOpSchema>;

/** Rótulo curto (no idioma da viagem) do que uma operação fez. */
export type OpChange = { kind: TripOp["kind"]; label: string };

export class TripOpError extends Error {}

/** Operações que usam IA ou busca (lentas): a rota as trata com progresso. */
export const LONG_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["refineDays", "setArea", "setStayType", "pinHotel"]);
