import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import type { TripFrame } from "@/lib/frame/schema";
import { generateDays, MAX_DAYS } from "../build";
import { dayPlan, type PlannedDay } from "../days";
import { reconcileLodging } from "../lodging";
import type { Day, ProgressEvent, Trip } from "../schema";
import type { OpContext } from "./apply";
import { TripOpError } from "./ops";

const TEXT = {
  pt: {
    needsModel: "Esta operação precisa de IA e ela não está disponível agora.",
    steps: { areas: "Escolhendo bairros…", climate: "Consultando o clima…", plan: "Planejando os dias novos…", places: "Buscando lugares…", check: "Conferindo o roteiro…" } satisfies Record<ProgressEvent["step"], string>,
  },
  en: {
    needsModel: "This operation needs AI and it isn't available right now.",
    steps: { areas: "Choosing neighborhoods…", climate: "Checking the climate…", plan: "Planning the new days…", places: "Searching places…", check: "Checking the itinerary…" } satisfies Record<ProgressEvent["step"], string>,
  },
} satisfies Record<Locale, unknown>;

/**
 * Casa os dias que a viagem já tem com o novo plano de dias: para cada dia novo, na ordem, pega o primeiro dia antigo
 * ainda livre da mesma base e do mesmo tipo de deslocamento (`travel` ou não). Quem casa fica (com o `n` novo);
 * o resto precisa ser gerado. Assim, menos noites cortam os últimos dias normais da base e mais noites acrescentam no fim dela.
 * Pura: não muta as entradas.
 */
export function partitionDays(oldDays: Day[], next: PlannedDay[]): { kept: Map<number, Day>; toGenerate: PlannedDay[] } {
  const kept = new Map<number, Day>();
  const toGenerate: PlannedDay[] = [];
  const used = new Set<number>();
  for (const pd of next) {
    const wantTravel = pd.type === "travel";
    const i = oldDays.findIndex((od, k) => !used.has(k) && od.base === pd.base && (od.type === "travel") === wantTravel);
    if (i < 0) {
      toGenerate.push(pd);
      continue;
    }
    used.add(i);
    kept.set(pd.n, { ...oldDays[i], n: pd.n });
  }
  return { kept, toGenerate };
}

/**
 * Depois de mudar o esqueleto: mantém os dias que ainda cabem no novo plano (intocados, só renumerados), gera só os que faltam
 * e refaz a hospedagem da viagem inteira. Sem dia a gerar, não precisa de modelo. Pura em relação a `trip`.
 */
export async function reconcileDays(trip: Trip, nextFrame: TripFrame, ctx: OpContext): Promise<Trip> {
  const planned = dayPlan(nextFrame).slice(0, MAX_DAYS);
  const { kept, toGenerate } = partitionDays(trip.days, planned);
  let places = trip.places;
  const byN = new Map(kept);
  if (toGenerate.length > 0) {
    const T = TEXT[localeOrDefault(trip.lang ?? nextFrame.lang)];
    if (!ctx.model) throw new TripOpError(T.needsModel);
    const generated = await generateDays({
      profile: trip.profile,
      frame: nextFrame,
      planned: toGenerate,
      existing: { days: [...kept.values()], places: trip.places },
      model: ctx.model,
      fetchImpl: ctx.fetchImpl,
      userTexts: [],
      cacheDir: ctx.cacheDir,
      usageFile: ctx.usageFile,
      signal: ctx.signal,
      climate: trip.climate,
      onProgress: (e) => ctx.onProgress?.({ op: 0, message: T.steps[e.step] }),
    });
    places = generated.places;
    const wanted = new Set(toGenerate.map((p) => p.n));
    for (const d of generated.days) if (wanted.has(d.n)) byN.set(d.n, d);
  }
  const days = planned.flatMap((p) => byN.get(p.n) ?? []);
  return reconcileLodging({ ...trip, frame: nextFrame, days, places });
}
