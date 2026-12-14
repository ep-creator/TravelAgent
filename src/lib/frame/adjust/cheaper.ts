import { localeOrDefault } from "@/lib/i18n/locale";
import type { Stay } from "@/lib/sources/stays";
import { same } from "@/lib/text";
import { orderRange } from "@/lib/trip/budget";
import type { Range } from "@/lib/trip/range";
import { parkingStateOf, satisfiesParking } from "@/lib/trip/rules/parking";
import { effectiveRules, rulesForBase, ruleText, type EffectiveRule } from "@/lib/trip/rules/traveler-rules";
import { searchStaysFor, type StayTarget } from "../build";
import type { Base, StayArea, TripFrame } from "../schema";
import { adj, type Ctx } from "./context";
import { parkingFor, staySearch } from "./stays";

/** Hospedagem mais barata numa cidade que já estava no plano: só troca com preço real menor e sem quebrar regra. */

export type CheaperCity = {
  /** A cidade como estava, já com as noites novas. */
  base: Base;
  checkIn: string;
  /** O bairro que a planejadora pôs na frente; ausente = não sugeriu nenhum. */
  wanted?: Omit<StayArea, "stays">;
};

/** O que saiu da comparação: o índice do hotel que serve, ou por que nenhum serve. */
type Verdict = { pick: number } | { pick: null; why: "noStays" | "noPrice" | "notCheaper" } | { pick: null; why: "rule"; rule: EffectiveRule };

/** A 1ª regra de hotel que esta estadia não cumpre (sem confirmação conta como não cumprir). */
function brokenRule(stay: Stay, rules: EffectiveRule[]): EffectiveRule | undefined {
  return rules.find(
    (r) =>
      (r.kind === "breakfast" && stay.breakfast !== true) ||
      (r.kind === "lodgingParking" && !satisfiesParking({ parking: parkingStateOf(stay) }, r.parking ?? "nearby")),
  );
}

/** A estadia mais barata que `than` e que cumpre as regras. Estimativa não prova que é mais barato: só conta preço do Google. */
function cheapest(stays: Stay[], rules: EffectiveRule[], than?: Range): Verdict {
  if (!stays.length) return { pick: null, why: "noStays" };
  const now = than && orderRange(than);
  const priced = stays.flatMap((s, i) => (s.nightly && s.source === "google" ? [{ s, i, price: orderRange(s.nightly) }] : []));
  if (!priced.length) return { pick: null, why: "noPrice" };
  const cheaper = priced.filter(({ price }) => !now || (price.low < now.low && price.high <= now.high)).sort((a, b) => a.price.low - b.price.low);
  if (!cheaper.length) return { pick: null, why: "notCheaper" };
  const ok = cheaper.find(({ s }) => !brokenRule(s, rules));
  return ok ? { pick: ok.i } : { pick: null, why: "rule", rule: brokenRule(cheaper[0].s, rules)! };
}

/**
 * Para cada cidade: o hotel mais barato do bairro de agora e, se a planejadora sugeriu outro bairro (ou o de agora está
 * sem hotéis), o hotel de lá, buscado quando falta: no máximo uma busca por cidade. O que não deu vira aviso em `notes`.
 */
export async function cheaperLodging(frame: TripFrame, c: Ctx, cities: CheaperCity[]): Promise<{ bases: Base[]; notes: string[] }> {
  const L = adj(frame).cheaperNote;
  const allRules = effectiveRules(c.profile, frame);

  const looked = cities.map(({ base, checkIn, wanted }) => {
    const at = wanted ? base.areas.findIndex((a) => same(a.name, wanted.name)) : -1;
    const area: StayArea | undefined = base.areas[at] ?? (wanted && { ...wanted, stays: [] });
    const target: StayTarget | undefined =
      area && !area.stays.length ? { city: base.name, area, checkIn, nights: base.nights, parking: parkingFor(frame, base, c) } : undefined;
    return { base, at, area, target };
  });
  const targets = looked.flatMap((x) => x.target ?? []);
  // `searchStaysFor` sempre busca o 1º bairro; aqui a busca é opcional, então sem tempo ela nem começa
  const found = targets.length && Date.now() < c.deadline ? (await searchStaysFor(targets, staySearch(frame, c))).stays : [];

  const notes: string[] = [];
  const bases = looked.map(({ base, at, area, target }) => {
    const rules = rulesForBase(allRules, base.name);
    const ruleNote = (areaName: string, rule: EffectiveRule) => L.rule(areaName, base.name, ruleText(rule, localeOrDefault(frame.lang)));

    // primeiro, o hotel mais barato do bairro de agora
    const stays = base.areas[base.chosenArea]?.stays ?? [];
    const chosen = base.chosenStay === null ? undefined : stays[base.chosenStay];
    const here = cheapest(stays, rules, chosen?.nightly);
    const kept: Base = here.pick === null ? base : { ...base, chosenStay: here.pick };

    if (area && (at !== base.chosenArea || target)) {
      const options = target ? found[targets.indexOf(target)] : area.stays;
      if (!options) notes.push(L.notSearched(area.name, base.name));
      else {
        const price = kept.chosenStay === null ? undefined : stays[kept.chosenStay]?.nightly;
        const there = cheapest(options, rules, price ?? frame.estimates.nightly);
        if (there.pick !== null) {
          const next = { ...area, stays: options };
          const areas = at < 0 ? [next, ...base.areas] : base.areas.map((a, i) => (i === at ? next : a));
          return { ...base, areas, chosenArea: Math.max(0, at), chosenStay: there.pick };
        }
        notes.push(there.why === "rule" ? ruleNote(area.name, there.rule) : L[there.why](area.name, base.name));
      }
    }
    if (here.pick === null && here.why === "rule") notes.push(ruleNote(base.areas[base.chosenArea].name, here.rule));
    return kept;
  });
  return { bases, notes };
}
