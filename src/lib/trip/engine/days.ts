import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import type { Base, TripFrame } from "@/lib/frame/schema";
import { getClimate } from "@/lib/tools/climate";
import { generateDays, MAX_DAYS } from "../build";
import { dayPlan, type PlannedDay } from "../days";
import { chosenOf } from "../dayview";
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

/** A base de onde se chega ao dia: a do dia anterior; o 1º dia da viagem vem da origem. */
const ORIGIN = "\u0000origem";
const prevBase = (days: { base?: string }[], i: number) => (i === 0 ? ORIGIN : (days[i - 1]?.base ?? ""));

/**
 * Casamento dos dias antigos com o plano novo; `from` guarda, para cada `n` novo mantido, o índice do dia antigo.
 * Um dia de deslocamento só casa se chega da mesma base (ou da origem, no dia 1): o texto dele descreve aquele trecho,
 * e um trecho que mudou (base vizinha removida, adicionada ou trocada) pede o dia gerado de novo.
 */
function matchDays(oldDays: Day[], next: PlannedDay[]) {
  const kept = new Map<number, Day>();
  const from = new Map<number, number>();
  const toGenerate: PlannedDay[] = [];
  const used = new Set<number>();
  for (const [k, pd] of next.entries()) {
    const wantTravel = pd.type === "travel";
    const i = oldDays.findIndex(
      (od, j) =>
        !used.has(j) &&
        od.base === pd.base &&
        (od.type === "travel") === wantTravel &&
        (!wantTravel || prevBase(oldDays, j) === prevBase(next, k)),
    );
    if (i < 0) {
      toGenerate.push(pd);
      continue;
    }
    used.add(i);
    kept.set(pd.n, { ...oldDays[i], n: pd.n });
    from.set(pd.n, i);
  }
  return { kept, from, toGenerate };
}

/**
 * Casa os dias que a viagem já tem com o novo plano de dias: para cada dia novo, na ordem, pega o primeiro dia antigo
 * ainda livre da mesma base e do mesmo tipo de deslocamento (`travel` ou não). Quem casa fica (com o `n` novo);
 * o resto precisa ser gerado. Assim, menos noites cortam os últimos dias normais da base e mais noites acrescentam no fim dela.
 * Dia de deslocamento que agora chega de outra base (ou deixou de ser o 1º da viagem, ou passou a ser) é gerado de novo.
 * Pura: não muta as entradas.
 */
export function partitionDays(oldDays: Day[], next: PlannedDay[]): { kept: Map<number, Day>; toGenerate: PlannedDay[] } {
  const { kept, toGenerate } = matchDays(oldDays, next);
  return { kept, toGenerate };
}

/** Mês (1 a 12) da data AAAA-MM-DD; inválida: undefined. */
const monthOf = (date?: string) => Number(date?.match(/^\d{4}-(\d{2})/)?.[1]) || undefined;

/**
 * O clima da viagem para o esqueleto novo: o mesmo, salvo se o mês de início mudou; então busca o clima típico do mês
 * novo na 1ª base (como a geração da viagem). Falha da busca: fica o clima antigo, sem erro.
 */
async function climateFor(trip: Trip, nextFrame: TripFrame, ctx: OpContext, announce: () => void): Promise<Trip["climate"]> {
  const month = monthOf(nextFrame.dates.start);
  const first = nextFrame.bases[0];
  if (!month || !first || month === monthOf(trip.frame?.dates.start)) return trip.climate;
  announce();
  try {
    const c = await getClimate({ latitude: first.latitude, longitude: first.longitude, month }, ctx.fetchImpl);
    return c.ok ? c : trip.climate;
  } catch {
    return trip.climate;
  }
}

/** O que os itens de hospedagem de uma base dizem: hotel, café e bairro escolhidos. */
function lodgingKey(base: Base | undefined): string {
  if (!base) return "";
  const { area, stay } = chosenOf(base);
  return JSON.stringify([stay?.name ?? null, stay?.breakfast === true, area?.name ?? null]);
}

/**
 * Depois de mudar o esqueleto: mantém os dias que ainda cabem no novo plano (intocados, só renumerados), gera só os que faltam
 * e refaz a hospedagem dos dias que mudaram. Sem dia a gerar, não precisa de modelo. Mês de início novo: clima novo.
 * Pura em relação a `trip`.
 */
export async function reconcileDays(trip: Trip, nextFrame: TripFrame, ctx: OpContext, opIndex = 0): Promise<Trip> {
  const T = TEXT[localeOrDefault(trip.lang ?? nextFrame.lang)];
  const planned = dayPlan(nextFrame).slice(0, MAX_DAYS);
  const { kept, from, toGenerate } = matchDays(trip.days, planned);
  if (toGenerate.length > 0 && !ctx.model) throw new TripOpError(T.needsModel);
  const climate = await climateFor(trip, nextFrame, ctx, () => ctx.onProgress?.({ op: opIndex, message: T.steps.climate }));
  let places = trip.places;
  const byN = new Map(kept);
  if (toGenerate.length > 0) {
    const generated = await generateDays({
      profile: trip.profile,
      frame: nextFrame,
      planned: toGenerate,
      existing: { days: [...kept.values()], places: trip.places },
      model: ctx.model!,
      fetchImpl: ctx.fetchImpl,
      userTexts: [],
      cacheDir: ctx.cacheDir,
      usageFile: ctx.usageFile,
      signal: ctx.signal,
      climate,
      onProgress: (e) => ctx.onProgress?.({ op: opIndex, message: T.steps[e.step] }),
    });
    places = generated.places;
    const wanted = new Set(toGenerate.map((p) => p.n));
    for (const d of generated.days) if (wanted.has(d.n)) byN.set(d.n, d);
  }
  const days = planned.flatMap((p) => byN.get(p.n) ?? []);

  // Só os dias que mudaram recebem check-in e café: o que a pessoa tirou à mão nas bases intactas não volta.
  const touched = new Set(toGenerate.map((p) => p.n));
  planned.forEach((p, i) => {
    const oi = from.get(p.n);
    if (oi === undefined) return;
    if (trip.days[oi].base !== p.base) touched.add(p.n);
    if (trip.days[oi - 1]?.base !== planned[i - 1]?.base) touched.add(p.n);
  });
  // base cujo hotel (ou café, ou bairro) mudou (cheaper, datas que refazem a busca, ajuste livre): todos os dias dela
  // e o dia seguinte à última noite (o café) refazem a hospedagem
  const oldBases = new Map((trip.frame?.bases ?? []).map((b) => [b.id, b]));
  const changedStay = new Set(nextFrame.bases.filter((b) => oldBases.has(b.id) && lodgingKey(oldBases.get(b.id)) !== lodgingKey(b)).map((b) => b.id));
  planned.forEach((p, i) => {
    if (!changedStay.has(p.base)) return;
    touched.add(p.n);
    const after = planned[i + 1];
    if (after && after.base !== p.base) touched.add(after.n);
  });
  return reconcileLodging({ ...trip, frame: nextFrame, days, places, climate }, { days: [...touched] });
}
