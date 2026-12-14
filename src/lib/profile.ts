import { z } from "zod";
import { same } from "@/lib/text";
import { FactTextSchema, MAX_FACTS, TravelerFactSchema } from "@/lib/trip/rules/traveler-facts";
import { RuleInputSchema, TravelerRuleSchema } from "@/lib/trip/rules/traveler-rules";

/**
 * Traveler DNA — o que a agente sabe sobre a viagem.
 * Tudo é opcional: o perfil começa vazio e é preenchido aos poucos pela conversa.
 * `inferred` lista os campos que a agente DEDUZIU (não foram ditos explicitamente),
 * para a interface mostrar "(deduzido)" e o usuário poder corrigir.
 */

export const PartyType = z.enum(["solo", "couple", "friends", "family"]);
export const Pacing = z.enum(["slow", "balanced", "intense"]);
/** Estilo de hospedagem antigo: só existe para ler perfis salvos; veja `LODGING_STYLE_TO_TYPE`. */
export const LodgingStyle = z.enum(["boutique", "authentic", "luxury", "budget", "social"]);
export const LodgingType = z.enum(["hotel", "apartment", "guesthouse", "hostel"]);
export const Breakfast = z.enum(["required", "nice", "no"]);
export const Driving = z.enum(["yes", "no", "if-worth"]);

export const LodgingSchema = z.object({
  type: LodgingType,
  breakfast: Breakfast.optional().describe("required = faz questão de café da manhã; nice = seria bom; no = tanto faz"),
  notes: z.string().optional(),
});
export type Lodging = z.infer<typeof LodgingSchema>;

/** Perfil antigo guardava `lodging` como estilo (string); vira o tipo mais próximo, sem o café. */
const LODGING_STYLE_TO_TYPE: Record<z.infer<typeof LodgingStyle>, z.infer<typeof LodgingType>> = {
  boutique: "hotel",
  luxury: "hotel",
  authentic: "guesthouse",
  budget: "guesthouse",
  social: "hostel",
};

const lodgingFromLegacy = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  if (v in LODGING_STYLE_TO_TYPE) return { type: LODGING_STYLE_TO_TYPE[v as keyof typeof LODGING_STYLE_TO_TYPE] };
  return LodgingType.safeParse(v).success ? { type: v } : v;
};
export const BudgetLevel = z.enum(["economic", "moderate", "comfortable", "luxury"]);

export const DestinationKind = z.enum(["city", "region", "country"]);
export type DestinationKind = z.infer<typeof DestinationKind>;

export const DestinationSchema = z.object({
  name: z.string().min(1).describe("Nome da cidade/região como o usuário vai reconhecer"),
  country: z.string().optional(),
  admin1: z.string().optional().describe("Estado/província"),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  kind: DestinationKind.optional().describe("Copie o 'kind' do geocode: city, region ou country"),
});
export type Destination = z.infer<typeof DestinationSchema>;

/** Tipo do destino; sem `kind` (perfis antigos), nome igual ao país conta como país. */
export function destinationKind(d: Destination): DestinationKind {
  if (d.kind) return d.kind;
  return d.country && same(d.name, d.country) ? "country" : "city";
}

export const ProfileFields = {
  destination: DestinationSchema.optional(),
  destinationIdea: z
    .string()
    .optional()
    .describe("Quando ainda não há destino fixo: a vontade em texto (ex.: 'montanha e comida boa')"),
  origin: z.string().optional().describe("Cidade de onde o viajante sai"),
  party: z
    .object({
      type: PartyType,
      size: z.number().int().min(1).max(30).optional(),
      children: z.number().int().min(0).max(10).optional().describe("Quantas crianças (menores de 18) vão"),
      childrenAges: z.array(z.number().int().min(0).max(17)).optional().describe("Idade de cada criança"),
      notes: z.string().optional().describe("Ex.: 'com criança de 4 anos'"),
    })
    .optional(),
  when: z
    .object({
      month: z.string().optional().describe("Mês ou época, ex.: 'novembro'"),
      startDate: z.string().optional().describe("ISO yyyy-mm-dd"),
      endDate: z.string().optional().describe("ISO yyyy-mm-dd"),
      days: z.number().int().min(1).max(90).optional(),
    })
    .optional(),
  pacing: Pacing.optional(),
  lodging: z.preprocess(lodgingFromLegacy, LodgingSchema).optional(),
  driving: Driving.optional().describe("Alguém vai dirigir? yes, no ou if-worth (se valer a pena)"),
  food: z
    .object({
      priority: z.enum(["low", "medium", "high"]).optional(),
      likes: z.array(z.string()).optional(),
      restrictions: z.array(z.string()).optional(),
    })
    .optional(),
  interests: z.array(z.string()).optional(),
  avoid: z.array(z.string()).optional(),
  notes: z
    .array(z.string().min(1).max(200))
    .optional()
    .describe("Anotações curtas (uma frase) sobre o que for importante e não couber nos outros campos"),
  budget: z
    .object({
      level: BudgetLevel.optional(),
      amount: z.number().positive().optional(),
      currency: z.string().length(3).optional(),
    })
    .optional(),
};

/** Teto de regras explícitas por viagem. */
export const MAX_RULES = 30;

export const TravelerProfileSchema = z.object({
  ...ProfileFields,
  inferred: z.array(z.string()).default([]),
  /** Regras explícitas do viajante; fora de `ProfileFields` para não cair no merge genérico de listas. */
  rules: z.array(TravelerRuleSchema).max(MAX_RULES).optional(),
  /** Ids das regras automáticas (`auto-*`) que o viajante desligou. */
  rulesOff: z.array(z.string()).max(30).optional(),
  /** Fatos do viajante nesta viagem (o que ele é ou já tem); fora de `ProfileFields` pelo mesmo motivo das regras. */
  facts: z.array(TravelerFactSchema).max(MAX_FACTS).optional(),
});

export type TravelerProfile = z.infer<typeof TravelerProfileSchema>;
export type ProfileKey = keyof typeof ProfileFields;

export const PROFILE_KEYS = Object.keys(ProfileFields) as ProfileKey[];

/** Patch enviado pelo modelo: qualquer subconjunto dos campos + quais foram deduzidos. */
/** No patch, `type` é opcional: o modelo pode mandar só o café sobre um tipo já registrado. */
const LodgingPatchSchema = z.preprocess(lodgingFromLegacy, LodgingSchema.partial({ type: true }));

export const ProfilePatchSchema = z.object({
  ...ProfileFields,
  lodging: LodgingPatchSchema.optional(),
  inferredKeys: z
    .array(z.enum(PROFILE_KEYS as [ProfileKey, ...ProfileKey[]]))
    .optional()
    .describe("Campos deste patch que você DEDUZIU, em vez de o usuário ter dito"),
  remove: z
    .array(z.enum(PROFILE_KEYS as [ProfileKey, ...ProfileKey[]]))
    .optional()
    .describe("Campos que o usuário corrigiu e devem ser apagados"),
  addRules: z.array(RuleInputSchema).max(10).optional().describe("Regras novas que o viajante exige"),
  removeRules: z
    .array(z.string())
    .optional()
    .describe("Ids de regras a remover; id 'auto-*' desliga a regra automática"),
  addFacts: z
    .array(FactTextSchema)
    .max(10)
    .optional()
    .describe("Fatos novos sobre o viajante ou o que ele já tem (documento, carteira, ingresso comprado, reserva feita, saúde), uma frase cada"),
  removeFacts: z.array(z.string()).optional().describe("Ids de fatos a remover"),
});

export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;

export const emptyProfile = (): TravelerProfile => ({ inferred: [] });

/** O que o esqueleto usa do perfil: se mudar, o esqueleto do turno fica velho. O mês só conta sem data de ida (a data manda). */
export function frameInputs(p: TravelerProfile): string {
  const d = p.destination;
  return JSON.stringify([
    d && [d.name, d.latitude, d.longitude],
    p.origin,
    [p.party?.size, p.party?.children, p.party?.childrenAges],
    [p.when?.days, p.when?.startDate, p.when?.endDate, p.when?.startDate ? undefined : p.when?.month],
  ]);
}
