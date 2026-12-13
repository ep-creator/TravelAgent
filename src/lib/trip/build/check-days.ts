import type { Base } from "@/lib/frame/schema";
import { haversineM, type Place } from "@/lib/tools/places";
import { orderRange } from "../budget";
import type { PlannedDay } from "../days";
import type { Day, Item } from "../schema";
import type { AliasesByModelDay, ModelDay } from "./ask-plan";
import type { BuildText } from "./build.text";
import { isMealKind } from "./meals";
import { FREE_OR_MEAL_TITLE_RE, norm, type SameCityBase } from "./place-match";
import { dayCalendar } from "./plan-prompt";

type CheckInput = {
  planned: PlannedDay[];
  /** Último dia da viagem inteira: o da volta. */
  lastN: number;
  /** Data de início da viagem (ISO): dá o dia da semana, para não encaixar lugar fechado. */
  startDate: string;
  /** O que o modelo devolveu. */
  asked: { days: ModelDay[]; aliasesByModelDay: AliasesByModelDay };
  baseById: Map<string, Base>;
  byBase: Map<string, Place[]>;
  byId: Map<string, Place>;
  sameCityBase: SameCityBase;
  /** Lugares dos dias que ficam: não se repetem. */
  usedBefore: string[];
  w: BuildText;
};

type ResolvedDay = { pd: PlannedDay; md?: ModelDay; type: Day["type"]; dayItems: Item[] };

/** O lugar de verdade de um item do modelo: pelo código curto (P1..Pn), pelo id exato ou, na falta deles, pelo título. */
function resolveModelPlace(
  { byBase, byId, sameCityBase }: CheckInput,
  used: Set<string>,
  pdBase: string,
  rawId: string | null,
  title: string,
  chunkAliases?: Map<string, Place>,
): Place | undefined {
  const candidates: (Place | undefined)[] = [];
  if (rawId) {
    const cleanId = rawId.trim();
    candidates.push(chunkAliases?.get(cleanId.toUpperCase()), byId.get(cleanId), byId.get(`google:${cleanId}`));
  }
  const basePool = byBase.get(pdBase) ?? [];
  const nt = norm(title).trim();
  if (nt.length >= 4 && !FREE_OR_MEAL_TITLE_RE.test(title)) {
    candidates.push(
      basePool.find((p) => !used.has(p.id) && norm(p.name) === nt),
      basePool.find((p) => !used.has(p.id) && (norm(p.name).includes(nt) || (norm(p.name).length >= 5 && nt.includes(norm(p.name))))),
    );
  }
  return candidates.find((p): p is Place => !!p && sameCityBase(p.baseId, pdBase) && !isMealKind(p.kind) && !used.has(p.id));
}

/** Passada 1: resolve tudo o que o modelo já escolheu, garantindo que dias anteriores não roubem paradas dos seguintes. Marca os lugares em `used`. */
function resolveDays(o: CheckInput, used: Set<string>): { resolved: ResolvedDay[]; removed: number } {
  const { planned, lastN, asked, baseById } = o;
  let removed = 0;
  const usedModelDays = new Set<number>();
  /** Dia do modelo pelo `n`; pela posição só se aquele índice ainda não foi usado. */
  const modelDay = (n: number, i: number) => {
    let k = asked.days.findIndex((d, j) => d.n === n && !usedModelDays.has(j));
    if (k < 0 && i < asked.days.length && !usedModelDays.has(i)) k = i;
    if (k < 0) return undefined;
    usedModelDays.add(k);
    return asked.days[k];
  };
  const resolved = planned.map((pd, i) => {
    const md = modelDay(pd.n, i);
    const mdAliases = md ? asked.aliasesByModelDay.get(md) : undefined;
    const items: Item[] = [];
    for (const it of md?.items ?? []) {
      const p = resolveModelPlace(o, used, pd.base, it.placeId, it.title, mdAliases);
      if (it.placeId && !p) {
        removed++;
        continue;
      }
      if (!p) {
        items.push({
          slot: it.slot,
          ...(it.time ? { time: it.time } : {}),
          placeId: null,
          title: it.title,
          note: it.note,
          walkMinFromPrev: null,
          price: it.price ? orderRange(it.price) : null,
          role: it.role,
          ...(it.durationMin !== null && it.durationMin >= 0 && { durationMin: it.durationMin }),
          ...(it.tip && { tip: it.tip }),
        });
        continue;
      }
      used.add(p.id);
      items.push({
        slot: it.slot,
        ...(it.time ? { time: it.time } : {}),
        placeId: p.id,
        title: p.name,
        note: it.note,
        walkMinFromPrev: null,
        price: it.price ? orderRange(it.price) : null,
        role: it.role,
        ...(it.durationMin !== null && it.durationMin >= 0 && { durationMin: it.durationMin }),
        ...(it.tip && { tip: it.tip }),
      });
    }
    let type: Day["type"] = "travel";
    let dayItems = items;
    const isEndpointTravel = pd.type === "travel" && (pd.n === 1 || pd.n === lastN);
    if (isEndpointTravel) {
      // chegada ou partida: no máximo 1 atividade com lugar, leve
      let kept = false;
      dayItems = items.flatMap((x) => {
        if (!x.placeId) return [x];
        if (kept) {
          removed++;
          return [];
        }
        kept = true;
        return [{ ...x, role: "secondary" as const }];
      });
    } else if (pd.type !== "travel") {
      // bate-volta só quando a base tem bate-voltas no esqueleto
      const hasDayTrips = (baseById.get(pd.base)?.dayTrips.length ?? 0) > 0;
      type = md && (md.type === "free" || (md.type === "daytrip" && hasDayTrips)) ? md.type : "normal";
    }
    return { pd, md, type, dayItems };
  });
  return { resolved, removed };
}

/** Passada 2: garante >= 2 visitas/atrações em todo dia intermediário (excluindo chegada e partida) quando há acervo na base. Marca os lugares em `used`. */
function fillDays(o: CheckInput, resolved: ResolvedDay[], used: Set<string>): { days: Day[]; warnings: string[] } {
  const { lastN, startDate, baseById, byBase, byId, w } = o;
  const warnings: string[] = [];
  const days = resolved.map(({ pd, md, type: initType, dayItems: initItems }): Day => {
    let type = initType;
    let dayItems = initItems;
    const isInteriorDay = pd.n > 1 && pd.n < lastN;
    let placed = dayItems.filter((x) => x.placeId);
    if (isInteriorDay && placed.length < 2) {
      const needed = 2 - placed.length;
      const cal = dayCalendar(startDate, pd.n, w);
      const isOpen = (p: Place) => !cal || !p.closedDays?.includes(cal.weekdayKey);
      const anchorPlace = placed[0]?.placeId ? byId.get(placed[0].placeId) : undefined;
      const candidates = (byBase.get(pd.base) ?? [])
        .filter((p) => !used.has(p.id) && !isMealKind(p.kind))
        .sort((a, b) => {
          const openDiff = Number(isOpen(b)) - Number(isOpen(a));
          if (openDiff !== 0) return openDiff;
          if (anchorPlace) return haversineM(anchorPlace, a) - haversineM(anchorPlace, b);
          return 0;
        });
      const picks = candidates.slice(0, needed);
      if (picks.length) {
        if (type === "free") type = "normal";
        const usedSlots = new Set(dayItems.map((x) => x.slot));
        const candidateSlots = (["morning", "afternoon", "sunset"] as const).filter((s) => !usedSlots.has(s));
        const fillTimes: Record<"morning" | "afternoon" | "sunset", string> = { morning: "09:30", afternoon: "14:30", sunset: "17:00" };
        const addedItems: Item[] = picks.map((p, idx) => {
          used.add(p.id);
          const slot = candidateSlots[idx] ?? "afternoon";
          return {
            slot,
            time: fillTimes[slot],
            placeId: p.id,
            title: p.name,
            note: p.description ?? w.pickedNote(p.name, baseById.get(pd.base)?.name ?? pd.base),
            walkMinFromPrev: null,
            price: null,
            role: placed.length + idx === 0 ? ("anchor" as const) : ("secondary" as const),
            durationMin: 90,
            ...(p.openingHours ? { tip: w.hoursTip(p.openingHours) } : {}),
          };
        });
        const cleanExisting = dayItems.filter((x) => x.placeId || !FREE_OR_MEAL_TITLE_RE.test(x.title));
        const SLOT_ORDER = ["morning", "lunch", "afternoon", "sunset", "evening"] as const;
        dayItems = [...cleanExisting, ...addedItems].sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
        placed = dayItems.filter((x) => x.placeId);
      }
    }
    if (type === "normal") {
      const substantive = dayItems.filter((x) => x.placeId || !FREE_OR_MEAL_TITLE_RE.test(x.title));
      if (!substantive.length) {
        type = "free";
        warnings.push(w.dayLeftFree(pd.n));
      } else if (placed.length && !placed.some((x) => x.role === "anchor")) {
        placed[0].role = "anchor";
      }
    } else if (isInteriorDay && placed.length && !placed.some((x) => x.role === "anchor")) {
      placed[0].role = "anchor";
    }
    return { n: pd.n, type, base: pd.base, title: md?.title ?? w.dayTitle(pd.n), summary: md?.summary ?? "", items: dayItems };
  });
  return { days, warnings };
}

/** Confere os dias do modelo: só ficam lugares da lista, sem repetir, e dia intermediário não fica vazio se há atração. */
export function checkDays(o: CheckInput): { days: Day[]; warnings: string[] } {
  const used = new Set<string>(o.usedBefore);
  const { resolved, removed } = resolveDays(o, used);
  const { days, warnings } = fillDays(o, resolved, used);
  if (removed) warnings.unshift(o.w.removed(removed));
  return { days, warnings };
}
