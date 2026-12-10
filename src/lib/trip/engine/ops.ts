import { z } from "zod";
import { LodgingType, ProfilePatchSchema } from "@/lib/profile";
import { TripFrameSchema } from "@/lib/frame/schema";
import { PlaceSchema } from "@/lib/tools/places";
import { ClimateSchema, CostsSchema, DaySchema, OverviewSchema } from "../schema";
import { DayNum, ItemIdx, TripEditSchema } from "../edit";

/** Catálogo das operações que mudam uma viagem salva. Uma chamada leva uma lista delas, aplicada como lote atômico. */
const PublicOps = [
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
] as const;

/** Operações internas: só o servidor (a conversa) as aplica; a rota pública `/ops` não as aceita. */
export const InternalOps = [
  z.object({ kind: z.literal("setProfile"), patch: ProfilePatchSchema }),
  z.object({ kind: z.literal("setOutline"), frame: TripFrameSchema }),
  z.object({
    kind: z.literal("setDays"),
    days: z.array(DaySchema).min(1),
    places: z.array(PlaceSchema),
    overview: OverviewSchema,
    costs: CostsSchema.optional(),
    climate: ClimateSchema.nullable(),
    title: z.string().trim().min(1).max(80).optional(),
    coverImage: z.url({ protocol: /^https?$/ }).optional(),
    /** Idioma em que os dias foram escritos (o do esqueleto): a viagem passa a ele; ausente, fica o dela. */
    lang: z.enum(["pt", "en"]).optional(),
  }),
] as const;

export const TripOpSchema = z.discriminatedUnion("kind", [...PublicOps, ...InternalOps]);

/** O que a rota pública aceita: o catálogo sem as operações internas. */
export const PublicTripOpSchema = z.discriminatedUnion("kind", [...PublicOps]);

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

/** Prazo de um lote sob a trava (abaixo do `maxDuration` das rotas): uma busca presa não segura a viagem para sempre. */
export const OPS_DEADLINE_MS = 230_000;
/** Prazo quando o lote muda a estrutura do esqueleto (planejadora, buscas e geração dos dias novos). */
export const STRUCTURAL_DEADLINE_MS = 780_000;

/** Operações que usam IA ou busca (lentas): a rota as trata com progresso. */
export const LONG_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["refineDays", "setArea", "setStayType", "pinHotel", ...STRUCTURAL_OPS]);

/** Operações que podem chamar o modelo (refino, planejadora, geração de dias): a rota passa o modelo e exige a chave. */
export const MODEL_OPS: ReadonlySet<TripOp["kind"]> = new Set<TripOp["kind"]>(["refineDays", ...STRUCTURAL_OPS]);
