import type { Place } from "@/lib/tools/places";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { checkTrip, type Finding } from "../rules/checks";
import { TripSchema, tripStage, tripVersion, type Trip } from "../schema";
import { withTripLock, type TripStore } from "../store";
import { applyOps, type OpContext } from "./apply";
import { TripOpError, type OpChange, type TripOp } from "./ops";

/** A viagem mudou desde a versão que quem chamou viu (outra aba, outra operação). */
export class TripConflictError extends Error {
  constructor(public current: number) {
    super(`Conflito de versão (atual: ${current}).`);
  }
}

export class NoHistoryError extends Error {}

export type RunResult = { trip: Trip; changes: OpChange[]; findings: Finding[]; summary?: string };

const TEXT = {
  pt: { notFound: "Viagem não encontrada.", nothingToUndo: "Não há o que desfazer.", aborted: "Operação cancelada." },
  en: { notFound: "Trip not found.", nothingToUndo: "Nothing to undo.", aborted: "Operation cancelled." },
} satisfies Record<Locale, unknown>;

/** Carrega a viagem (dentro da trava) e confere a versão; viagem inexistente não tem idioma, vale o padrão. */
async function loadChecked(store: TripStore, tripId: string, baseVersion: number): Promise<Trip> {
  const trip = await store.get(tripId);
  if (!trip) throw new TripOpError(TEXT[localeOrDefault(undefined)].notFound);
  const current = tripVersion(trip);
  if (current !== baseVersion) throw new TripConflictError(current);
  return trip;
}

/**
 * Aplica um lote de operações como uma única versão: guarda a anterior no histórico e salva a nova com `baseVersion + 1`.
 * Qualquer erro antes do `save` (cancelamento inclusive) deixa viagem e histórico como estavam.
 */
export function runOps(o: {
  store: TripStore;
  tripId: string;
  baseVersion: number;
  ops: TripOp[];
  source: "ui" | "chat" | "auto";
  ctx: OpContext;
}): Promise<RunResult> {
  return withTripLock(o.tripId, async () => {
    const before = await loadChecked(o.store, o.tripId, o.baseVersion);
    const applied = await applyOps(before, o.ops, o.ctx);
    // cancelado depois do lote (o pedido caiu, o prazo venceu): nada é salvo
    const checkAbort = () => {
      if (o.ctx.signal?.aborted) throw new TripOpError(TEXT[localeOrDefault(before.lang)].aborted);
    };
    checkAbort();
    const next: Trip = { ...applied.trip, version: o.baseVersion + 1 };
    // valida antes de empilhar: o lote não pode gerar uma viagem que o `save` recusaria
    TripSchema.parse(next);
    await o.store.pushVersion(before, { source: o.source, label: applied.changes.map((c) => c.label).join(" ") });
    try {
      checkAbort();
      await o.store.save(next);
    } catch (e) {
      // sem `save`, a entrada recém-empilhada seria um fantasma igual ao estado atual
      await o.store.popVersion(o.tripId);
      throw e;
    }
    return {
      trip: next,
      changes: applied.changes,
      findings: checkTrip(next, localeOrDefault(next.lang)),
      ...(applied.summary !== undefined ? { summary: applied.summary } : {}),
    };
  });
}

/**
 * Restaura a versão anterior inteira. O conteúdo restaurado é salvo com `versão atual + 1` (os números só crescem,
 * então um push futuro nunca sobrescreve um arquivo do histórico) e a desfeita não entra no histórico: não há refazer.
 * Os metadados (link de compartilhamento, dono, revisão) ficam os atuais. Numa viagem pronta, a versão anterior de
 * outro estágio (a de antes da montagem) não é restaurada: conta como nada a desfazer, e ela fica no histórico.
 */
export function undoTrip(o: { store: TripStore; tripId: string; baseVersion: number }): Promise<{ trip: Trip; label: string }> {
  return withTripLock(o.tripId, async () => {
    const current = await loadChecked(o.store, o.tripId, o.baseVersion);
    // viagem pronta não volta ao rascunho: a versão de antes da montagem (outro estágio) não é desfeita
    const stage = tripStage(current);
    const popped = await o.store.popVersion(o.tripId, stage === "ready" ? (prev) => tripStage(prev) === "ready" : undefined);
    if (!popped) throw new NoHistoryError(TEXT[localeOrDefault(current.lang)].nothingToUndo);
    const restored: Trip = {
      ...popped.trip,
      id: o.tripId,
      shareToken: current.shareToken,
      review: current.review,
      ownerId: current.ownerId,
      version: tripVersion(current) + 1,
    };
    await o.store.save(restored);
    return { trip: restored, label: popped.label };
  });
}

/** Acrescenta lugares ao catálogo da viagem (os que já existem por id ficam). Sem versão nova e sem histórico. */
export function rememberPlaces(o: { store: TripStore; tripId: string; places: Place[] }): Promise<void> {
  return withTripLock(o.tripId, async () => {
    const trip = await o.store.get(o.tripId);
    if (!trip) throw new TripOpError(TEXT[localeOrDefault(undefined)].notFound);
    const known = new Set(trip.places.map((p) => p.id));
    const fresh: Place[] = [];
    for (const p of o.places) {
      if (known.has(p.id)) continue;
      known.add(p.id);
      fresh.push(p);
    }
    if (!fresh.length) return;
    await o.store.save({ ...trip, places: [...trip.places, ...fresh] });
  });
}

type MetaPatch = Partial<Pick<Trip, "shareToken" | "review">>;

/** Metadados (link de compartilhamento, revisão) sob a mesma trava (o patch pode ser função da viagem lida dentro dela); não mexe na versão nem no histórico. */
export function updateTripMeta(o: { store: TripStore; tripId: string; patch: MetaPatch | ((current: Trip) => MetaPatch) }): Promise<Trip> {
  return withTripLock(o.tripId, async () => {
    const trip = await o.store.get(o.tripId);
    if (!trip) throw new TripOpError(TEXT[localeOrDefault(undefined)].notFound);
    const next: Trip = { ...trip, ...(typeof o.patch === "function" ? o.patch(trip) : o.patch) };
    await o.store.save(next);
    return next;
  });
}
