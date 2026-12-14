import { same } from "@/lib/text";
import { haversineM } from "@/lib/tools/places";
import { slug } from "../build";
import type { Base } from "../schema";

/** A planejadora renomeou a base (ex.: "Kyoto" por "Quioto") quando a nova fica até esta distância da antiga. */
const RENAME_MAX_M = 20_000;

/**
 * Para cada base do plano, o índice da base antiga que ela continua (ou undefined, se é nova). Cada antiga
 * casa uma vez só: primeiro pelo nome, na ordem (cidade repetida casa com a próxima de mesmo nome); depois,
 * para as que sobraram, pelo slug do nome igual ao id antigo ou pela mais próxima até 20 km (renomeada).
 * A base pedida em `addBase` (`added`) nunca casa por renome.
 */
export function matchBases(olds: Base[], plan: { name: string; latitude: number; longitude: number }[], added?: string): (number | undefined)[] {
  const used = new Set<number>();
  const match: (number | undefined)[] = plan.map((p) => {
    const k = olds.findIndex((b, i) => !used.has(i) && same(b.name, p.name));
    if (k < 0) return undefined;
    used.add(k);
    return k;
  });
  plan.forEach((p, j) => {
    if (match[j] !== undefined || (added !== undefined && same(p.name, added))) return;
    let k = olds.findIndex((b, i) => !used.has(i) && b.id === slug(p.name));
    if (k < 0) {
      let nearest = RENAME_MAX_M;
      olds.forEach((b, i) => {
        const m = haversineM(b, p);
        if (!used.has(i) && m <= nearest) {
          nearest = m;
          k = i;
        }
      });
    }
    if (k >= 0) {
      used.add(k);
      match[j] = k;
    }
  });
  return match;
}
