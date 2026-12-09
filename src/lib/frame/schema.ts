import { z } from "zod";
import type { FlightOption, FlightsResult } from "@/lib/sources/flights";
import type { Stay } from "@/lib/sources/stays";
import type { FrameBudget } from "./budget";
import { RangeSchema } from "@/lib/trip/range";

const SourceSchema = z.enum(["google", "estimate", "osm"]);

/** Link externo do cartão: só http(s). Qualquer outra coisa vira ausente, sem derrubar o frame. */
const LinkSchema = z
  .url({ protocol: /^https?$/ })
  .optional()
  .catch(undefined);

export const FlightOptionSchema = z.object({
  label: z.enum(["cheapest", "best"]),
  price: RangeSchema,
  airlines: z.array(z.string()),
  stops: z.number(),
  durationMin: z.number(),
  source: SourceSchema,
  link: LinkSchema,
});

export const StaySchema = z.object({
  name: z.string(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  nightly: RangeSchema.optional(),
  total: RangeSchema.optional(),
  rating: z.number().optional(),
  reviews: z.number().optional(),
  amenities: z.array(z.string()),
  breakfast: z.boolean().optional(),
  /** Estacionamento: no local, público perto, ou "none" (as comodidades dizem que não tem); ausente = não confirmado. */
  parking: z.enum(["onsite", "nearby", "none"]).optional(),
  why: z.string().optional(),
  link: LinkSchema,
  image: LinkSchema,
  source: SourceSchema,
});

export const FlightsResultSchema = z.object({
  options: z.array(FlightOptionSchema),
  typicalRange: RangeSchema.optional(),
  level: z.enum(["low", "typical", "high"]).optional(),
  /** link da busca no Google Voos; inválido vira ausente, e o cartão some com o link */
  searchUrl: LinkSchema,
  source: SourceSchema,
  fetchedAt: z.string().optional(),
  note: z.string().optional(),
  chosen: z.number().int().min(0),
});

export const StayAreaSchema = z.object({
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  why: z.string(),
  stays: z.array(StaySchema).max(3),
});

export const BaseSchema = z.object({
  /** slug do nome */
  id: z.string(),
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  nights: z.number().int().min(0),
  why: z.string(),
  anchors: z.array(z.string()),
  dayTrips: z.array(z.string()),
  areas: z.array(StayAreaSchema),
  chosenArea: z.number().int().min(0),
  chosenStay: z.number().int().min(0).nullable(),
});

export const LegSchema = z.object({
  from: z.string(),
  to: z.string(),
  mode: z.enum(["flight", "train", "bus", "car", "ferry"]),
  durationMin: z.number().optional(),
  costPerPerson: RangeSchema.optional(),
  source: SourceSchema,
  why: z.string().optional(),
});

export const FrameBudgetLineSchema = z.object({
  key: z.enum(["flights", "legs", "lodging", "car", "food", "transport"]),
  label: z.string(),
  range: RangeSchema,
  source: SourceSchema,
});

export const FrameBudgetSchema = z.object({
  lines: z.array(FrameBudgetLineSchema),
  total: RangeSchema,
  vsBudget: z
    .object({ status: z.enum(["under", "within", "over"]), diff: RangeSchema })
    .optional(),
  missing: z.array(z.literal("flights")).optional(),
});

export const TripFrameSchema = z.object({
  /** cresce a cada ajuste */
  version: z.number().int(),
  status: z.enum(["draft", "approved"]),
  /** a do perfil (currencyOf) */
  currency: z.string(),
  people: z.object({
    adults: z.number().int(),
    children: z.number().int(),
    childrenAges: z.array(z.number()),
  }),
  /** example = datas de exemplo no meio do mês */
  dates: z.object({ start: z.string(), end: z.string(), example: z.boolean() }),
  iata: z.object({ from: z.string(), to: z.string() }),
  bases: z.array(BaseSchema),
  legs: z.array(LegSchema),
  flights: FlightsResultSchema,
  car: z.object({
    perBase: z.record(
      z.string(),
      z.object({ use: z.boolean(), why: z.string() }),
    ),
  }),
  estimates: z.object({
    foodPerDayPerPerson: RangeSchema,
    localTransportPerDayPerPerson: RangeSchema,
    carPerDay: RangeSchema,
    /** diária de hospedagem usada quando o bairro não tem nenhuma estadia com preço */
    nightly: RangeSchema,
  }),
  budget: FrameBudgetSchema,
  notes: z.array(z.string()),
  /** Idioma em que o esqueleto foi escrito; ausente (esqueletos antigos e os em português) = português. */
  lang: z.enum(["pt", "en"]).optional(),
});

export type TripFrame = z.infer<typeof TripFrameSchema>;
export type Base = z.infer<typeof BaseSchema>;
export type StayArea = z.infer<typeof StayAreaSchema>;
export type Leg = z.infer<typeof LegSchema>;

// Os esquemas Zod acompanham os tipos das fontes: se um divergir, o tsc acusa aqui.
type Assert<T extends true> = T;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type _Compat = [
  Assert<Same<z.infer<typeof FlightOptionSchema>, FlightOption>>,
  Assert<Same<z.infer<typeof StaySchema>, Stay>>,
  Assert<
    Same<
      z.infer<typeof FlightsResultSchema>,
      Omit<FlightsResult, "searchUrl"> & { searchUrl?: string; chosen: number }
    >
  >,
  Assert<Same<z.infer<typeof FrameBudgetSchema>, FrameBudget>>,
];
