import {
  MAX_RULES,
  PROFILE_KEYS,
  TravelerProfileSchema,
  type Destination,
  type ProfilePatch,
  type TravelerProfile,
} from "@/lib/profile";
import { addFacts as appendFacts } from "@/lib/trip/rules/traveler-facts";
import { newRuleId } from "@/lib/trip/rules/traveler-rules";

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
