import { z } from "zod";
import { LodgingType } from "@/lib/profile";

const BaseRef = z.string().min(1).describe("Id ou nome da base (sem distinguir maiúsculas nem acentos)");
const Index = z.number().int().min(0);
/** Índice ou nome (o nome é comparado sem maiúsculas nem acentos). */
const IndexOrName = z.union([Index, z.string().min(1)]);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD");

export const FrameChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nights"), base: BaseRef, nights: z.number().int().min(1) }),
  z.object({ kind: z.literal("removeBase"), base: BaseRef }),
  z.object({
    kind: z.literal("addBase"),
    name: z.string().min(1).describe("Cidade da nova base"),
    nights: z.number().int().min(1),
    after: BaseRef.describe("Base depois da qual a nova entra"),
  }),
  z.object({ kind: z.literal("chooseArea"), base: BaseRef, area: IndexOrName.describe("Índice ou nome do bairro") }),
  z.object({
    kind: z.literal("chooseStay"),
    base: BaseRef,
    area: IndexOrName.describe("Índice ou nome do bairro"),
    stay: IndexOrName.describe("Índice ou nome da estadia"),
  }),
  z.object({ kind: z.literal("stayType"), type: LodgingType }),
  z.object({ kind: z.literal("car"), base: BaseRef, use: z.boolean() }),
  z.object({ kind: z.literal("chooseFlight"), option: z.union([Index, z.enum(["cheapest", "best"])]).describe("Índice da opção ou cheapest/best") }),
  z.object({ kind: z.literal("dates"), start: IsoDate, end: IsoDate }),
  z.object({ kind: z.literal("cheaper") }),
  z.object({
    kind: z.literal("custom"),
    instruction: z.string().trim().min(3).max(300).describe("Pedido livre para ajustar o esqueleto (ex.: trocar transporte para trem, pedir bairro mais boêmio, incluir bate-volta)"),
  }),
]);
export type FrameChange = z.infer<typeof FrameChangeSchema>;
