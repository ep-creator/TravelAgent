import { z } from "zod";
import type { TripFrame } from "@/lib/frame/schema";
import type { Locale } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";

/**
 * Regras do viajante: o que ele exige explicitamente (ex.: "só hotel com garagem").
 * Ficam no perfil da viagem; algumas nascem sozinhas de outras respostas (regras automáticas).
 * Este módulo só importa tipos de profile.ts/frame, para profile.ts poder importar os schemas sem ciclo.
 */

export const RULE_KINDS = ["lodgingParking", "breakfast", "minNightsPerBase", "noLuggageStops", "maxTransferHours", "free"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

const RuleFieldsSchema = z.object({
  text: z.string().trim().min(1).max(200).describe("A regra nas palavras do viajante"),
  kind: z.enum(RULE_KINDS),
  parking: z.enum(["onsite", "nearby"]).optional().describe("Só em lodgingParking"),
  value: z.number().int().min(1).max(24).optional().describe("minNightsPerBase (noites) / maxTransferHours (horas)"),
  baseName: z.string().trim().min(1).max(80).optional().describe("Ausente = viagem inteira"),
});

/** Regra nova (chat ou tela): lodgingParking sem parking, ou mínimo de noites/limite de horas sem value, nunca seriam checados. */
export const RuleInputSchema = RuleFieldsSchema.superRefine((r, ctx) => {
  if (r.kind === "lodgingParking" && !r.parking)
    ctx.addIssue({ code: "custom", path: ["parking"], message: "lodgingParking precisa de parking (onsite ou nearby)" });
  if ((r.kind === "minNightsPerBase" || r.kind === "maxTransferHours") && r.value === undefined)
    ctx.addIssue({ code: "custom", path: ["value"], message: `${r.kind} precisa de value` });
});

/** Regra salva: sem a checagem acima, para regras antigas continuarem carregando (parkingNeed cobre o parking ausente). */
export const TravelerRuleSchema = RuleFieldsSchema.extend({
  id: z.string().min(1).max(60),
  source: z.enum(["chat", "ui"]),
});
export type TravelerRule = z.infer<typeof TravelerRuleSchema>;
export type EffectiveRule = TravelerRule & { auto?: true };

/** Mesma comparação de `same` em frame/rules (sem acento, caixa nem espaço); local para não criar ciclo de import. */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const same = (a: string, b: string) => fold(a) === fold(b);

const TEXT = {
  pt: {
    breakfast: "Café da manhã incluso",
    parkingNearby: (base: string) => `Estacionamento perto da hospedagem em ${base}`,
    auto: "automática",
  },
  en: {
    breakfast: "Breakfast included",
    parkingNearby: (base: string) => `Parking near the lodging in ${base}`,
    auto: "automatic",
  },
} satisfies Record<Locale, unknown>;

/** Id novo "r1", "r2"… que não colide com os existentes. */
export function newRuleId(existing: string[]): string {
  const taken = new Set(existing);
  let n = 1;
  while (taken.has(`r${n}`)) n++;
  return `r${n}`;
}

/** Regras explícitas + automáticas (café obrigatório, carro na base), menos as desligadas em `rulesOff`. */
export function effectiveRules(profile: TravelerProfile, frame?: TripFrame): EffectiveRule[] {
  const explicit = profile.rules ?? [];
  const off = new Set(profile.rulesOff ?? []);
  const out: EffectiveRule[] = [...explicit];

  if (profile.lodging?.breakfast === "required" && !explicit.some((r) => r.kind === "breakfast") && !off.has("auto-breakfast")) {
    out.push({ id: "auto-breakfast", source: "chat", kind: "breakfast", text: TEXT.pt.breakfast, auto: true });
  }

  for (const base of frame?.bases ?? []) {
    const id = `auto-parking-${base.id}`;
    if (!frame?.car.perBase[base.id]?.use || off.has(id)) continue;
    const covered = explicit.some((r) => r.kind === "lodgingParking" && (!r.baseName || same(r.baseName, base.name)));
    if (covered) continue;
    out.push({ id, source: "chat", kind: "lodgingParking", parking: "nearby", baseName: base.name, text: TEXT.pt.parkingNearby(base.name), auto: true });
  }
  return out;
}

/** Regras da viagem inteira + as presas à base (nome comparado sem caixa/acento/espaço). */
export function rulesForBase(rules: EffectiveRule[], baseName: string): EffectiveRule[] {
  return rules.filter((r) => !r.baseName || same(r.baseName, baseName));
}

/** O estacionamento exigido na base: regra explícita vence (onsite > nearby); senão, carro na base pede "nearby". */
export function parkingNeed(
  profile: TravelerProfile,
  base: { id: string; name: string },
  carUse: boolean,
): "onsite" | "nearby" | undefined {
  // lodgingParking sem parking (dado de antes da checagem) conta como "nearby": ela já suprime a automática
  const mine = (profile.rules ?? []).filter((r) => r.kind === "lodgingParking" && (!r.baseName || same(r.baseName, base.name)));
  if (mine.some((r) => r.parking === "onsite")) return "onsite";
  if (mine.length) return "nearby";
  if (carUse && !(profile.rulesOff ?? []).includes(`auto-parking-${base.id}`)) return "nearby";
  return undefined;
}

/** Uma linha por regra para o prompt do chat: o id (é o que vai em removeRules), o texto numa linha só e a marca de automática. */
export function ruleLines(rules: EffectiveRule[], locale: Locale): string[] {
  return rules.map((r) => `- ${r.id}: ${ruleText(r, locale).replace(/\s+/g, " ").trim()}${r.auto ? ` (${TEXT[locale].auto})` : ""}`);
}

/** Texto exibido/injetado: as palavras do viajante; as automáticas são montadas no idioma pedido. */
export function ruleText(rule: EffectiveRule, locale: Locale): string {
  if (rule.auto) {
    if (rule.kind === "breakfast") return TEXT[locale].breakfast;
    if (rule.kind === "lodgingParking") return TEXT[locale].parkingNearby(rule.baseName ?? "");
  }
  return rule.text;
}
