import { z } from "zod";
import type { Locale } from "@/lib/i18n/locale";
import { addFacts as appendFacts, FactTextSchema, MAX_FACTS, TravelerFactSchema } from "@/lib/trip/traveler-facts";
import { newRuleId, RuleInputSchema, TravelerRuleSchema } from "@/lib/trip/traveler-rules";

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

const fold = (s?: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/** Tipo do destino; sem `kind` (perfis antigos), nome igual ao país conta como país. */
export function destinationKind(d: Destination): DestinationKind {
  if (d.kind) return d.kind;
  return d.country && fold(d.name) === fold(d.country) ? "country" : "city";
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

export const MAX_NOTES = 20;

const uniq = (xs: string[]) => Array.from(new Set(xs.map((x) => x.trim()).filter(Boolean)));

/**
 * Mescla um patch no perfil. Regras:
 * - objetos aninhados são mesclados campo a campo;
 * - listas (likes, interests, avoid…) acumulam sem duplicar;
 * - um campo dito explicitamente deixa de ser "deduzido";
 * - `remove` apaga o campo.
 */
export function mergeProfile(prev: TravelerProfile, patch: ProfilePatch, now: Date = new Date()): TravelerProfile {
  const next: TravelerProfile = { ...prev, inferred: [...prev.inferred] };
  const { inferredKeys = [], remove = [], addRules, removeRules, addFacts, removeFacts, ...fields } = patch;

  for (const key of PROFILE_KEYS) {
    const value = fields[key];
    if (value === undefined) continue;

    const current = next[key];
    if (Array.isArray(value)) {
      const merged = uniq([...((current as string[] | undefined) ?? []), ...value]);
      // anotações: guarda só as 20 mais recentes
      next[key] = (key === "notes" ? merged.slice(-MAX_NOTES) : merged) as never;
    } else if (value && typeof value === "object" && key !== "destination") {
      const merged: Record<string, unknown> = { ...((current as object | undefined) ?? {}) };
      for (const [k, v] of Object.entries(value)) {
        if (v === undefined) continue;
        const old = merged[k];
        // idades das crianças: substituídas por inteiro (gêmeos [5, 5] não se deduplicam)
        merged[k] = k !== "childrenAges" && Array.isArray(v) && Array.isArray(old) ? uniq([...(old as string[]), ...(v as string[])]) : v;
      }
      next[key] = merged as never;
    } else {
      // destination é substituído por inteiro (mudar de cidade troca as coordenadas),
      // mas preserva o kind se o mesmo ponto for reenviado sem ele
      if (key === "destination" && value && typeof value === "object") {
        const destVal = value as Destination;
        const prevDest = prev.destination;
        if (
          !destVal.kind &&
          prevDest?.kind &&
          Math.abs(prevDest.latitude - destVal.latitude) < 0.01 &&
          Math.abs(prevDest.longitude - destVal.longitude) < 0.01
        ) {
          next[key] = { ...destVal, kind: prevDest.kind } as never;
        } else {
          next[key] = value as never;
        }
      } else {
        next[key] = value as never;
      }
    }

    const isInferred = inferredKeys.includes(key);
    next.inferred = isInferred
      ? uniq([...next.inferred, key])
      : next.inferred.filter((k) => k !== key);
  }

  for (const key of remove) {
    delete next[key];
    next.inferred = next.inferred.filter((k) => k !== key);
  }

  // regras: tratadas à parte do laço genérico (têm id e não acumulam por igualdade de texto)
  if (addRules?.length || removeRules?.length) {
    let rules = [...(prev.rules ?? [])];
    const rulesOff = [...(prev.rulesOff ?? [])];
    for (const id of removeRules ?? []) {
      if (id.startsWith("auto-")) {
        if (!rulesOff.includes(id) && rulesOff.length < 30) rulesOff.push(id);
      } else {
        rules = rules.filter((r) => r.id !== id);
      }
    }
    for (const input of addRules ?? []) {
      if (rules.length >= MAX_RULES) break; // teto do schema: o que passar disso é descartado (ver droppedRules)
      rules.push({ ...input, id: newRuleId(rules.map((r) => r.id)), source: "chat" });
    }
    next.rules = rules;
    if (rulesOff.length) next.rulesOff = rulesOff;
  }

  // fatos: também à parte (têm id); texto repetido não entra de novo e o excesso do teto é descartado (ver droppedFacts)
  if (addFacts?.length || removeFacts?.length) {
    const removed = new Set(removeFacts ?? []);
    const kept = (prev.facts ?? []).filter((f) => !removed.has(f.id));
    next.facts = appendFacts(kept, addFacts ?? [], now.toISOString()).facts;
  }

  return TravelerProfileSchema.parse(next);
}

/** Quantas regras de `addRules` o merge descarta por causa do teto (as remoções do mesmo patch abrem espaço antes). */
export function droppedRules(prev: TravelerProfile, patch: ProfilePatch): number {
  const removed = new Set((patch.removeRules ?? []).filter((id) => !id.startsWith("auto-")));
  const kept = (prev.rules ?? []).filter((r) => !removed.has(r.id)).length;
  return Math.max(0, (patch.addRules?.length ?? 0) - Math.max(0, MAX_RULES - kept));
}

/** Quantos fatos de `addFacts` o merge descarta por causa do teto (repetidos não contam: só são ignorados). */
export function droppedFacts(prev: TravelerProfile, patch: ProfilePatch): number {
  const removed = new Set(patch.removeFacts ?? []);
  const kept = (prev.facts ?? []).filter((f) => !removed.has(f.id));
  return appendFacts(kept, patch.addFacts ?? [], "").dropped;
}

/** Campos mínimos para propor o esqueleto da viagem e montar o roteiro. */
export const REQUIRED_FOR_ITINERARY: ProfileKey[] = [
  "destination",
  "when",
  "party",
  "pacing",
  "origin",
  "budget",
  "interests",
  "lodging",
  "driving",
];

export function missingForItinerary(profile: TravelerProfile): ProfileKey[] {
  return REQUIRED_FOR_ITINERARY.filter((key) => {
    switch (key) {
      case "when": {
        const w = profile.when;
        // época e duração: dias + (mês ou data de início), ou as duas datas
        return !((w?.days && (w.month || w.startDate)) || (w?.startDate && w?.endDate));
      }
      case "party": {
        const p = profile.party;
        return !(p?.type && p.size && !childrenAgesMissing(profile));
      }
      case "budget":
        return !(profile.budget?.level || profile.budget?.amount);
      case "interests":
        return !profile.interests?.length;
      case "lodging":
        return !(profile.lodging?.type && profile.lodging.breakfast);
      default:
        return profile[key] === undefined;
    }
  });
}

/** O funil do esqueleto exige os mesmos obrigatórios do roteiro. */
export const missingForFrame = missingForItinerary;

/** Há crianças declaradas e as idades não cobrem todas. */
export function childrenAgesMissing(profile: TravelerProfile): boolean {
  const ages = profile.party?.childrenAges?.length ?? 0;
  const n = profile.party?.children ?? ages; // sem `children`, as idades definem quantas são
  return n > 0 && ages !== n;
}

/** Ordem em que a entrevista avança: o código decide o próximo assunto, o modelo só o formula. */
export const TOPIC_ORDER: ProfileKey[] = [
  "destination",
  "when",
  "party",
  "pacing",
  "origin",
  "budget",
  "interests",
  "lodging",
  "driving",
  "food",
  "avoid",
];

export const TOPIC_LABEL: Record<ProfileKey, string> = {
  destination: "destino (ou a vontade de viagem)",
  destinationIdea: "ideia de destino",
  origin: "cidade de saída",
  party: "quem vai viajar",
  when: "a época e quantos dias",
  pacing: "ritmo da viagem",
  lodging: "o tipo de hospedagem e se fazem questão de café da manhã",
  driving: "se alguém vai dirigir",
  food: "comida",
  interests: "o que vocês querem ver (interesses)",
  avoid: "o que evitar",
  notes: "anotações",
  budget: "o orçamento",
};

/** Os rótulos dos assuntos e as partes que faltam, por idioma (o português é o de sempre). */
const LABELS = {
  pt: {
    topic: TOPIC_LABEL,
    monthOrDates: "o mês (ou as datas)",
    howManyDays: "quantos dias",
    breakfast: "se fazem questão de café da manhã",
    lodgingType: "o tipo de hospedagem",
    childrenAges: "a idade das crianças",
  },
  en: {
    topic: {
      destination: "destination (or the kind of trip they want)",
      destinationIdea: "destination idea",
      origin: "departure city",
      party: "who is traveling",
      when: "when and for how many days",
      pacing: "trip pace",
      lodging: "the type of lodging and whether breakfast matters",
      driving: "whether anyone will drive",
      food: "food",
      interests: "what they want to see (interests)",
      avoid: "what to avoid",
      notes: "notes",
      budget: "the budget",
    } satisfies Record<ProfileKey, string>,
    monthOrDates: "the month (or the dates)",
    howManyDays: "how many days",
    breakfast: "whether breakfast matters",
    lodgingType: "the type of lodging",
    childrenAges: "the children's ages",
  },
} satisfies Record<Locale, unknown>;

/** O que falta da época: com dias, só o mês (ou as datas); com mês ou datas, só os dias; sem nada, os dois. */
export function whenLabel(profile: TravelerProfile, locale: Locale = "pt"): string {
  const L = LABELS[locale];
  const w = profile.when;
  const temDias = Boolean(w?.days || (w?.startDate && w?.endDate));
  const temEpoca = Boolean(w?.month || w?.startDate);
  if (temDias && !temEpoca) return L.monthOrDates;
  if (temEpoca && !temDias) return L.howManyDays;
  return L.topic.when;
}

/** O que falta da hospedagem: só o tipo, só o café, ou os dois. */
export function lodgingLabel(profile: TravelerProfile, locale: Locale = "pt"): string {
  const L = LABELS[locale];
  const temTipo = Boolean(profile.lodging?.type);
  const temCafe = Boolean(profile.lodging?.breakfast);
  if (temTipo && !temCafe) return L.breakfast;
  if (temCafe && !temTipo) return L.lodgingType;
  return L.topic.lodging;
}

/** Quem vai: com crianças sem idades, só pede as idades. */
export function partyLabel(profile: TravelerProfile, locale: Locale = "pt"): string {
  return childrenAgesMissing(profile) ? LABELS[locale].childrenAges : LABELS[locale].topic.party;
}

/** Rótulo do assunto para este perfil: "when", "lodging" e "party" dizem só o que falta. */
export function topicLabel(key: ProfileKey, profile: TravelerProfile, locale: Locale = "pt"): string {
  if (key === "when") return whenLabel(profile, locale);
  if (key === "lodging") return lodgingLabel(profile, locale);
  if (key === "party") return partyLabel(profile, locale);
  return LABELS[locale].topic[key];
}

/** O rótulo fixo de um assunto (sem olhar o perfil). */
export const topicName = (key: ProfileKey, locale: Locale = "pt"): string => LABELS[locale].topic[key];

/**
 * Primeiro assunto do funil ainda sem resposta, ou null quando todos foram respondidos.
 * Exceção: só com destinationIdea e os demais obrigatórios preenchidos, devolve "destination" (falta fechar a cidade).
 */
export function nextTopic(profile: TravelerProfile): ProfileKey | null {
  const missing = new Set(missingForItinerary(profile));
  // só a vontade (destinationIdea) passa do 1º assunto, mas o roteiro exige um destino concreto:
  // com os outros obrigatórios respondidos, o destino volta a ser o próximo assunto
  if (missing.size === 1 && missing.has("destination") && profile.destinationIdea !== undefined) return "destination";
  for (const key of TOPIC_ORDER) {
    if (key === "destination") {
      if (profile.destination === undefined && profile.destinationIdea === undefined) return key;
    } else if (REQUIRED_FOR_ITINERARY.includes(key)) {
      if (missing.has(key)) return key;
    } else if (profile[key] === undefined) {
      return key;
    }
  }
  return null;
}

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
