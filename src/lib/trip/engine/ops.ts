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
  // operações estruturais do esqueleto: refazem só os dias afetados
  z.object({ kind: z.literal("setNights"), base: z.string().min(1), nights: z.number().int().min(1).max(13) }),
  z.object({ kind: z.literal("removeBase"), base: z.string().min(1) }),
  z.object({ kind: z.literal("addBase"), name: z.string().trim().min(2).max(80), nights: z.number().int().min(1).max(13), after: z.string().min(1) }),
  z.object({ kind: z.literal("replaceBase"), base: z.string().min(1), name: z.string().trim().min(2).max(80) }),
  z.object({ kind: z.literal("setDates"), start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ kind: z.literal("cheaper") }),
  z.object({ kind: z.literal("frameCustom"), instruction: z.string().trim().min(3).max(300) }),
]);

export type TripOp = z.infer<typeof TripOpSchema>;

/** Rótulo curto (no idioma da viagem) do que uma operação fez. */
export type OpChange = { kind: TripOp["kind"]; label: string };

export class TripOpError extends Error {}

/** Operações que mudam a estrutura do esqueleto (noites, bases, datas, preço) e refazem só os dias afetados. */
export const STRUCTURAL_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>([
  "setNights",
  "removeBase",
  "addBase",
  "replaceBase",
  "setDates",
  "cheaper",
  "frameCustom",
]);

/** Operações que usam IA ou busca (lentas): a rota as trata com progresso. */
export const LONG_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["refineDays", "setArea", "setStayType", "pinHotel", ...STRUCTURAL_OPS]);

/** Operações que podem chamar o modelo (refino, planejadora, geração de dias): a rota passa o modelo e exige a chave. */
export const MODEL_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["refineDays", ...STRUCTURAL_OPS]);
