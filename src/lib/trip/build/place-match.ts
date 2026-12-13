import type { Base } from "@/lib/frame/schema";
import { stripAccents } from "@/lib/text";
import { haversineM } from "@/lib/tools/places";

/** Nome comparável de lugar ou cidade: sem acento e sem maiúsculas (espaços ficam). */
export const norm = (s: string) => stripAccents(s.toLowerCase());

/** Título que não é lugar: tempo livre ou refeição. */
export const FREE_OR_MEAL_TITLE_RE = /\b(livre|descanso|almo[cç]o|jantar|caf[eé] da manh[aã]|free|rest|lunch|dinner|breakfast)\b/i;

/** As duas bases (por id) são a mesma cidade? Vale para a base repetida na volta e para cidades a até 20 km. */
export type SameCityBase = (aId?: string, bId?: string) => boolean;

export const sameCityBaseIn =
  (baseById: Map<string, Base>): SameCityBase =>
  (aId, bId) => {
    if (!aId || !bId) return false;
    if (aId === bId) return true;
    const a = baseById.get(aId);
    const b = baseById.get(bId);
    return !!a && !!b && (norm(a.name) === norm(b.name) || haversineM(a, b) <= 20_000);
  };
