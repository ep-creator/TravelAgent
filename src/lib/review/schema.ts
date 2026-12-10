import { z } from "zod";
import { PublicTripOpSchema } from "@/lib/trip/engine/ops";

export const REVIEW_CATEGORIES = ["documents", "age", "openingDays", "bookings", "car", "logistics", "health", "money", "other"] as const;

/** Um achado do revisor "viajante experiente". A política (policy.ts) corrige `action` e `id` depois da IA. */
export const ReviewFindingSchema = z.object({
  /** Estável: categoria + alvo; o código recalcula (findingId). */
  id: z.string().min(1).max(120),
  category: z.enum(REVIEW_CATEGORIES),
  severity: z.enum(["high", "medium", "low"]),
  action: z.enum(["auto", "ask", "warn"]),
  message: z.string().min(1).max(400),
  day: z.number().int().min(1).max(14).optional(),
  baseId: z.string().optional(),
  placeId: z.string().optional(),
  source: z.object({ url: z.url({ protocol: /^https?$/ }), title: z.string().max(200) }).optional(),
  /** Correção única. */
  fix: z.array(PublicTripOpSchema).max(5).optional(),
  options: z.array(z.object({ label: z.string().max(120), ops: z.array(PublicTripOpSchema).min(1).max(5) })).max(3).optional(),
});

export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;
