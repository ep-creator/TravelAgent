import { z } from "zod";
import { PublicTripOpSchema } from "@/lib/trip/engine/ops";
import type { Trip } from "@/lib/trip/schema";

export const REVIEW_CATEGORIES = ["documents", "age", "openingDays", "bookings", "car", "logistics", "health", "money", "other"] as const;

/** Um achado do revisor "viajante experiente". A política (policy.ts) corrige `action` e `id` depois da IA. */
const findingShape = {
  /** Estável: categoria + alvo; o código recalcula (findingId). */
  id: z.string().min(1).max(120),
  category: z.enum(REVIEW_CATEGORIES),
  severity: z.enum(["high", "medium", "low"]),
  action: z.enum(["auto", "ask", "warn"]),
  message: z.string().min(1).max(400),
  day: z.number().int().min(1).max(14).optional(),
  /** Chave curta do assunto que o modelo dá a todo achado (ex.: "etias", "museu-x-fechado-segunda"): mantém o id estável. */
  topic: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  baseId: z.string().max(80).optional(),
  placeId: z.string().max(80).optional(),
  source: z.object({ url: z.url({ protocol: /^https?$/ }), title: z.string().max(200) }).optional(),
  /** Correção única. */
  fix: z.array(PublicTripOpSchema).max(5).optional(),
  options: z.array(z.object({ label: z.string().max(120), ops: z.array(PublicTripOpSchema).min(1).max(5) })).max(3).optional(),
};

export const ReviewFindingSchema = z.object(findingShape);

/** O que o modelo devolve: igual, mas sem `id` obrigatório (o código o calcula). */
export const ModelFindingSchema = z.object({ ...findingShape, id: findingShape.id.optional() });

export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

/** Os achados guardados que ainda passam no esquema (um item estragado no arquivo não derruba os outros). */
export function storedFindings(trip: Trip): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  for (const raw of trip.review?.findings ?? []) {
    const p = ReviewFindingSchema.safeParse(raw);
    if (p.success) out.push(p.data);
  }
  return out;
}
