import { z } from "zod";
import { TravelerProfileSchema } from "@/lib/profile";
import { PlaceSchema } from "@/lib/tools/places";
import { TripFrameSchema } from "@/lib/frame/schema";
import type { ReviewFinding } from "@/lib/review/schema";
import { RangeSchema } from "./range";

export { RangeSchema, type Range } from "./range";

export const SLOTS = ["morning", "lunch", "afternoon", "sunset", "evening"] as const;
export type Slot = (typeof SLOTS)[number];
export const SLOT_LABEL: Record<Slot, string> = {
  morning: "Manhã",
  lunch: "Almoço",
  afternoon: "Tarde",
  sunset: "Fim de tarde",
  evening: "Noite",
};

export const ClimateSchema = z.object({
  ok: z.literal(true),
  month: z.number(),
  avgHighC: z.number(),
  avgLowC: z.number(),
  rainyDayShare: z.number(),
  avgMonthlyRainMm: z.number(),
  years: z.array(z.number()),
  source: z.string(),
});

/** Custos estimados da viagem, na moeda do perfil. O total é somado pelo código (ver budget.ts). */
export const CostsSchema = z.object({
  flightPerPerson: RangeSchema.describe("Voo ida e volta por pessoa, saindo da cidade de origem"),
  lodgingPerNight: RangeSchema.describe("Diária de hospedagem para o grupo todo, no estilo do perfil"),
  foodPerDayPerPerson: RangeSchema.describe("Comida por dia por pessoa"),
  localTransportPerDayPerPerson: RangeSchema.describe("Transporte local por dia por pessoa"),
});
export type Costs = z.infer<typeof CostsSchema>;

export const ItemSchema = z.object({
  slot: z.enum(SLOTS),
  /** Horário sugerido ("HH:MM") quando o momento do dia importa; ausente/null = flexível. */
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  /** id de um lugar de `trip.places`; null = tempo livre / sem lugar específico */
  placeId: z.string().nullable(),
  title: z.string(),
  note: z.string(),
  walkMinFromPrev: z.number().nullable(),
  /** Faixa estimada por pessoa; só em item com lugar real. Viagens antigas não têm. */
  price: RangeSchema.nullable().optional(),
  /** Papel no dia (viagens antigas não têm): âncora, secundária ou refeição (encaixada pelo código). */
  role: z.enum(["anchor", "secondary", "meal", "lodging"]).optional(),
  durationMin: z.number().optional(),
  tip: z.string().optional(),
  /** Refeição: índice, no mesmo dia, do item âncora perto do qual ela fica. */
  near: z.number().int().min(0).optional(),
});
export type Item = z.infer<typeof ItemSchema>;

export const DAY_TYPES = ["normal", "daytrip", "travel", "free"] as const;
export type DayType = (typeof DAY_TYPES)[number];

export const DaySchema = z.object({
  n: z.number().int().min(1),
  /** Viagens antigas não têm tipo nem base. */
  type: z.enum(DAY_TYPES).optional(),
  /** id da base do esqueleto em que o dia acontece */
  base: z.string().optional(),
  title: z.string(),
  summary: z.string(),
  items: z.array(ItemSchema),
});
export type Day = z.infer<typeof DaySchema>;

export const EssentialsSchema = z.object({
  documents: z.string().describe("Visto, passaporte, vacinas e seguro-viagem para quem sai da origem"),
  money: z.string().describe("Moeda local, cartão vs espécie, impostos (ex.: sales tax) e cultura de gorjetas"),
  connectivity: z.string().describe("Tomadas, voltagem e dica de internet/eSIM"),
  gettingAround: z.string().describe("Como ir do aeroporto ao hotel, passe de transporte local, pedágios e estacionamento"),
  packing: z.string().describe("O que levar na mala considerando o clima real da época e os passeios"),
  safetyAndEtiquette: z.string().describe("Cuidados reais de segurança, golpes comuns e etiqueta local"),
  bookings: z.string().describe("O que precisa reservar com antecedência (atrações disputadas, parques, carro, restaurantes) e quando"),
});

export const OverviewSchema = z.object({
  why: z.string(),
  neighborhoods: z.array(z.object({ name: z.string(), why: z.string() })),
  checklist: z.array(z.string()),
  essentials: EssentialsSchema.optional(),
});

export const TRIP_STAGES = ["interview", "frame", "ready"] as const;
export type TripStage = (typeof TRIP_STAGES)[number];

/**
 * Estado da revisão "viajante experiente" (metadado: não gera versão nem histórico). Os achados são validados com
 * `ReviewFindingSchema` ao ler (review/service.ts); aqui só o formato, para não importar o motor de operações
 * (que importa este arquivo) e criar um ciclo.
 */
export const ReviewStateSchema = z.object({
  findings: z.array(z.custom<ReviewFinding>((v) => !!v && typeof v === "object" && !Array.isArray(v))).max(20),
  /** ISO do fim da última revisão ("" quando só houve dispensa). */
  at: z.string(),
  /** Ids dispensados (os 200 mais recentes). */
  dismissed: z.array(z.string().max(120)).max(200),
  /** Revisões do dia (data UTC AAAA-MM-DD): o teto diário. */
  runs: z.object({ date: z.string(), count: z.number().int().min(0) }),
  /** Versão da viagem a que os achados se referem (os índices de dia/item valem nela). */
  version: z.number().int().min(0).optional(),
  /** O que a última revisão corrigiu sozinha: rótulo de cada operação e o id do achado. */
  applied: z.array(z.object({ label: z.string().max(300), id: z.string().max(120) })).max(40).optional(),
  /** Versão da viagem logo depois das correções automáticas (o "desfazer" só vale enquanto ela for a de agora). */
  appliedVersion: z.number().int().min(0).optional(),
  /** Ids de achados já corrigidos sozinhos (os 200 mais recentes): não são aplicados sozinhos de novo. */
  autoApplied: z.array(z.string().max(120)).max(200).optional(),
  /** Ids dispensados porque a correção foi aplicada (os 200 mais recentes): a conversa mostra "resolvido", não "ignorado". */
  resolved: z.array(z.string().max(120)).max(200).optional(),
  /**
   * Os fechados pela conversa (resolveFinding da agente), sempre parte de `resolved`: o id e a resposta do viajante que
   * a agente citou ("" quando não citou), numa linha só e curta. Só a tela mostra; nunca volta ao modelo.
   */
  byChat: z.array(z.object({ id: z.string().max(120), answer: z.string().max(200) })).max(200).optional(),
});
export type ReviewState = z.infer<typeof ReviewStateSchema>;

export const TripSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{10}$/),
  createdAt: z.string(),
  title: z.string().trim().min(1).max(80).optional(),
  ownerId: z.string().min(1).max(64).optional(),
  shareToken: z.string().min(16).max(64).nullable().optional(),
  profile: TravelerProfileSchema,
  climate: ClimateSchema.nullable(),
  coverImage: z.url({ protocol: /^https?$/ }).optional().catch(undefined),
  places: z.array(PlaceSchema),
  /** Vazio só fora de `ready` (rascunho em entrevista ou com esqueleto, ainda sem roteiro). */
  days: z.array(DaySchema),
  overview: OverviewSchema,
  /** Viagens antigas não têm custos: a tela some com o orçamento. */
  costs: CostsSchema.optional(),
  /** Esqueleto aprovado que deu origem ao roteiro (viagens antigas não têm). */
  frame: TripFrameSchema.optional(),
  /** Idioma em que a viagem foi escrita; ausente (viagens antigas e as em português) = português. */
  lang: z.enum(["pt", "en"]).optional(),
  /** Versão do conteúdo, incrementada a cada edição pelo motor; ausente (viagens antigas) = 0. */
  version: z.number().int().min(0).optional(),
  /** Estágio da viagem; ausente (viagens antigas) = `ready`. */
  stage: z.enum(TRIP_STAGES).optional(),
  /** Última revisão do viajante experiente; viagens antigas não têm. */
  review: ReviewStateSchema.optional().catch(undefined),
}).superRefine((trip, ctx) => {
  if ((trip.stage ?? "ready") === "ready" && trip.days.length < 1) {
    ctx.addIssue({ code: "too_small", origin: "array", minimum: 1, inclusive: true, path: ["days"], message: "days precisa de ao menos 1 item" });
  }
});
export type Trip = z.infer<typeof TripSchema>;

export const tripStage = (trip: { stage?: TripStage }): TripStage => trip.stage ?? "ready";

export const tripVersion = (trip: Trip): number => trip.version ?? 0;

/** Períodos que o modelo preenche; o almoço (e as outras refeições) é encaixado pelo código. */
export const PLAN_SLOTS = ["morning", "afternoon", "sunset", "evening"] as const satisfies readonly Slot[];

/** O que o modelo devolve: sem ids da viagem, sem refeições e sem campos calculados. */
export const PlanSchema = z.object({
  days: z.array(
    z.object({
      n: z.number().int().describe("Número do dia, igual ao do plano de dias"),
      type: z
        .enum(DAY_TYPES)
        .describe('Dia "travel" fica "travel"; num dia "normal" use "normal", "daytrip" (bate-volta) ou "free" (livre)'),
      title: z.string().describe("Título curto do dia"),
      summary: z.string().describe("Uma frase sobre o espírito do dia"),
      items: z.array(
        z.object({
          slot: z.enum(PLAN_SLOTS),
          time: z
            .string()
            .regex(/^\d{2}:\d{2}$/)
            .nullable()
            .optional()
            .describe("Horário sugerido de início (ex.: '09:30') quando horário/fila importa, ou null se flexível"),
          placeId: z.string().nullable().describe("id EXATO da atração na lista (ex.: 'P1'), ou null para tempo livre"),
          title: z.string().describe("Nome da atração da lista, ou algo como 'Tarde livre'"),
          note: z.string().describe("Por que encaixa neste viajante, em 1 frase"),
          role: z.enum(["anchor", "secondary"]).describe("anchor = o centro do período; secondary = complemento perto dela"),
          durationMin: z.number().nullable().describe("Tempo sugerido no lugar, em minutos"),
          tip: z.string().nullable().describe("Dica prática curta (horário, ingresso, fila), ou null"),
          price: RangeSchema.nullable().describe("Ingresso estimado por pessoa (0–0 se grátis); null sem lugar"),
        }),
      ),
    }),
  ),
  overview: OverviewSchema,
  /** Só sem esqueleto: com ele, os custos vêm do frame e o prompt não pede este campo. */
  costs: CostsSchema.optional(),
});
export type Plan = z.infer<typeof PlanSchema>;

/** Na ordem em que acontecem: atrações por base, clima, plano, comida perto das âncoras, conferência. */
export const PROGRESS_STEPS = ["areas", "climate", "plan", "places", "check"] as const;
export type ProgressStep = (typeof PROGRESS_STEPS)[number];
export type ProgressEvent = { step: ProgressStep; status: "running" | "done" | "failed"; detail?: string };
