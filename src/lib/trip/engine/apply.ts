import type { LanguageModel } from "ai";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { applyTripEdit, type TripEdit } from "../edit";
import { reconcileLodging } from "../lodging";
import { refineTrip, type RefineRequest } from "../refine";
import type { Trip } from "../schema";
import { applySwap } from "../swap";
import { TripOpError, type OpChange, type TripOp } from "./ops";

export type OpContext = {
  model?: LanguageModel;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  cacheDir?: string;
  usageFile?: string;
  onProgress?: (e: { op: number; message: string }) => void;
};

/** Os textos do motor, no idioma da viagem (pt e en mudam juntos). */
const OP_TEXT = {
  pt: {
    aborted: "Operação cancelada.",
    notAnOption: "Esse lugar não é uma opção para a troca.",
    needsModel: "Esta operação precisa de IA e ela não está disponível agora.",
    label: {
      moveItem: (o: { day: number }) => `Dia ${o.day} reordenado.`,
      moveToDay: (o: { toDay: number }) => `Parada movida para o dia ${o.toDay}.`,
      updateItem: (o: { day: number }) => `Parada do dia ${o.day} atualizada.`,
      removeItem: (o: { day: number }) => `Parada removida do dia ${o.day}.`,
      addItem: (o: { day: number }) => `Parada adicionada ao dia ${o.day}.`,
      updateDay: (o: { day: number }) => `Dia ${o.day} atualizado.`,
      swapDays: (o: { dayA: number; dayB: number }) => `Dias ${o.dayA} e ${o.dayB} trocados.`,
      renameTrip: () => "Viagem renomeada.",
      addRule: () => "Regra adicionada.",
      removeRule: () => "Regra removida.",
      swapStop: (o: { day: number }) => `Parada trocada no dia ${o.day}.`,
      refineDays: (o: { day?: number }) => (o.day !== undefined ? `Dia ${o.day} ajustado.` : "Roteiro ajustado."),
    },
    progress: (n: number, total: number) => `Operação ${n} de ${total}…`,
  },
  en: {
    aborted: "Operation cancelled.",
    notAnOption: "That place isn't an option for the swap.",
    needsModel: "This operation needs AI and it isn't available right now.",
    label: {
      moveItem: (o: { day: number }) => `Day ${o.day} reordered.`,
      moveToDay: (o: { toDay: number }) => `Stop moved to day ${o.toDay}.`,
      updateItem: (o: { day: number }) => `Stop on day ${o.day} updated.`,
      removeItem: (o: { day: number }) => `Stop removed from day ${o.day}.`,
      addItem: (o: { day: number }) => `Stop added to day ${o.day}.`,
      updateDay: (o: { day: number }) => `Day ${o.day} updated.`,
      swapDays: (o: { dayA: number; dayB: number }) => `Days ${o.dayA} and ${o.dayB} swapped.`,
      renameTrip: () => "Trip renamed.",
      addRule: () => "Rule added.",
      removeRule: () => "Rule removed.",
      swapStop: (o: { day: number }) => `Stop swapped on day ${o.day}.`,
      refineDays: (o: { day?: number }) => (o.day !== undefined ? `Day ${o.day} adjusted.` : "Itinerary adjusted."),
    },
    progress: (n: number, total: number) => `Operation ${n} of ${total}…`,
  },
} satisfies Record<Locale, unknown>;

function labelOf(op: TripOp, locale: Locale): string {
  const L = OP_TEXT[locale].label as Record<string, (o: never) => string>;
  return (L[op.kind] ?? (() => ""))(op as never);
}

/**
 * Aplica as operações em sequência sobre a viagem em memória. Qualquer erro (edição, troca, ajuste, modelo, cancelamento)
 * propaga e nada do lote é devolvido; a viagem recebida nunca é alterada.
 */
export async function applyOps(
  trip: Trip,
  ops: TripOp[],
  ctx: OpContext,
): Promise<{ trip: Trip; changes: OpChange[]; summary?: string }> {
  const T = OP_TEXT[localeOrDefault(trip.lang)];
  const checkAbort = () => {
    if (ctx.signal?.aborted) throw new TripOpError(T.aborted);
  };

  let current = trip;
  let summary: string | undefined;
  const changes: OpChange[] = [];

  for (let i = 0; i < ops.length; i++) {
    checkAbort();
    const op = ops[i];
    ctx.onProgress?.({ op: i, message: T.progress(i + 1, ops.length) });

    if (op.kind === "swapStop") {
      const place = current.places.find((p) => p.id === op.placeId);
      if (!place) throw new TripOpError(T.notAnOption);
      current = applySwap(current, op.day, op.index, place, op.why, {
        ...(op.tip ? { tip: op.tip } : {}),
        ...(op.durationMin !== undefined ? { durationMin: op.durationMin } : {}),
      });
    } else if (op.kind === "refineDays") {
      if (!ctx.model) throw new TripOpError(T.needsModel);
      const request: RefineRequest =
        op.day !== undefined
          ? { scope: "day", day: op.day, instruction: op.instruction }
          : { scope: "trip", instruction: op.instruction };
      const refined = await refineTrip({
        trip: current,
        request,
        model: ctx.model,
        fetchImpl: ctx.fetchImpl,
        cacheDir: ctx.cacheDir,
        usageFile: ctx.usageFile,
      });
      // o ajuste refaz os itens do dia: o check-in e o café (gerados pelo código) voltam em seguida
      const touched = refined.trip.days.filter((d) => op.day === undefined || d.n === op.day);
      const baseIds = [...new Set(touched.flatMap((d) => (d.base ? [d.base] : [])))];
      current = reconcileLodging(refined.trip, baseIds);
      summary = refined.summary;
    } else {
      current = applyTripEdit(current, op as TripEdit);
    }

    changes.push({ kind: op.kind, label: labelOf(op, localeOrDefault(trip.lang)) });
  }
  checkAbort();

  return { trip: current, changes, ...(summary !== undefined ? { summary } : {}) };
}
