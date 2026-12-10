import type { LanguageModel } from "ai";
import { logScreenChange } from "@/lib/chat/screen-log";
import type { Locale } from "@/lib/i18n/locale";
import type { OpChange, TripOp } from "@/lib/trip/engine/ops";
import { TripOpError } from "@/lib/trip/engine/ops";
import { runOps, updateTripMeta } from "@/lib/trip/engine/service";
import { tripStage, tripVersion, type ReviewState, type Trip } from "@/lib/trip/schema";
import type { TripStore } from "@/lib/trip/store";
import { runReview } from "./run";
import { ReviewFindingSchema, type ReviewFinding } from "./schema";
import { REVIEW_TEXT } from "./service.text";

/** Revisões por viagem por dia (UTC). */
export const MAX_RUNS_PER_DAY = 3;
/** Ids dispensados guardados (os mais recentes). */
export const MAX_DISMISSED = 200;

/** Teto diário de revisões da viagem. */
export class ReviewCapError extends Error {
  constructor(locale: Locale) {
    super(REVIEW_TEXT[locale].cap);
  }
}

/** Já há uma revisão desta viagem em andamento (neste processo). */
export class ReviewBusyError extends Error {
  constructor(locale: Locale) {
    super(REVIEW_TEXT[locale].busy);
  }
}

/** Revisões em andamento neste processo (o app roda num só): uma por viagem, para o teto não ser driblado em paralelo. */
const reviewing = new Set<string>();

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Os achados guardados que ainda passam no esquema (um item estragado no arquivo não derruba os outros). */
export function storedFindings(trip: Trip): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  for (const raw of trip.review?.findings ?? []) {
    const p = ReviewFindingSchema.safeParse(raw);
    if (p.success) out.push(p.data);
  }
  return out;
}

const runsToday = (review: ReviewState | undefined, today: string) => (review?.runs.date === today ? review.runs.count : 0);

/** Operações por dia/posição: depois de um lote aplicado, os índices mudaram e a correção não vale mais. */
const INDEX_OPS: ReadonlySet<string> = new Set(["moveItem", "moveToDay", "swapDays", "swapStop", "updateItem", "removeItem", "addItem"]);
const STALE = { pt: " (revise de novo para corrigir)", en: " (review again to fix)" } satisfies Record<Locale, string>;

/** Achado `ask` cuja correção usa dia/posição vira `warn` sem correção (o id fica). */
function neutralizeStale(f: ReviewFinding, locale: Locale): ReviewFinding {
  if (f.action !== "ask") return f;
  const ops = [...(f.fix ?? []), ...(f.options ?? []).flatMap((o) => o.ops)];
  if (!ops.some((op) => INDEX_OPS.has(op.kind))) return f;
  const { fix: _fix, options: _options, ...rest } = f;
  void _fix;
  void _options;
  return { ...rest, action: "warn", message: rest.message.slice(0, 400 - STALE[locale].length) + STALE[locale] };
}

const emptyReview = (): ReviewState => ({ findings: [], at: "", dismissed: [], runs: { date: "", count: 0 } });

/**
 * Revisa a viagem pronta: IA (runReview), aplica num único lote (source "auto") as correções `auto` e guarda o resto.
 * Se o lote falhar (conflito, erro do motor), nada é aplicado e esses achados viram `ask`, com a mesma correção.
 * Só uma revisão por viagem de cada vez; o teto é de 3 por dia (UTC): a vaga é reservada antes de chamar o modelo
 * e só volta se o pedido for recusado antes de qualquer trabalho do modelo.
 */
export async function reviewTrip(o: {
  store: TripStore;
  tripId: string;
  model: LanguageModel;
  locale: Locale;
  signal?: AbortSignal;
  now?: Date;
}): Promise<{ findings: ReviewFinding[]; applied: OpChange[]; version: number }> {
  const now = o.now ?? new Date();
  const today = utcDay(now);
  const trip = await o.store.get(o.tripId);
  if (!trip) throw new TripOpError(REVIEW_TEXT[o.locale].notFound);
  if (tripStage(trip) !== "ready") throw new TripOpError(REVIEW_TEXT[o.locale].notReady);
  if (reviewing.has(o.tripId)) throw new ReviewBusyError(o.locale);
  if (runsToday(trip.review, today) >= MAX_RUNS_PER_DAY) throw new ReviewCapError(o.locale);

  reviewing.add(o.tripId);
  try {
    // reserva a vaga do dia (sob a trava, conferindo o teto de novo)
    await updateTripMeta({
      store: o.store,
      tripId: o.tripId,
      patch: (current) => {
        const n = runsToday(current.review, today);
        if (n >= MAX_RUNS_PER_DAY) throw new ReviewCapError(o.locale);
        return { review: { ...(current.review ?? emptyReview()), runs: { date: today, count: n + 1 } } };
      },
    });
    const startVersion = tripVersion(trip);
    const found = await runReview({
      trip,
      model: o.model,
      searchModel: o.model,
      locale: o.locale,
      dismissed: trip.review?.dismissed ?? [],
      signal: o.signal,
      now,
    });

    // todas as correções `auto` num só lote: tudo ou nada
    const autos = found.filter((f) => f.action === "auto");
    let applied: OpChange[] = [];
    let appliedIds = new Set<string>();
    let version = startVersion;
    if (autos.length) {
      const ops: TripOp[] = autos.flatMap((f) => f.fix ?? []);
      try {
        const r = await runOps({ store: o.store, tripId: o.tripId, baseVersion: startVersion, ops, source: "auto", ctx: { signal: o.signal } });
        applied = r.changes;
        appliedIds = new Set(autos.map((f) => f.id));
        version = tripVersion(r.trip);
        await logScreenChange(o.tripId, r.trip.lang, { review: applied.map((c) => c.label) });
      } catch (e) {
        o.signal?.throwIfAborted();
        console.warn("[review] lote automático não aplicado; os achados viram pergunta", (e as Error)?.message ?? e);
      }
    }
    // o id fica o mesmo (a política já o calculou); só a ação muda
    let findings = found
      .filter((f) => !appliedIds.has(f.id))
      .map((f): ReviewFinding => (f.action === "auto" ? { ...f, action: "ask" } : f));
    // com um lote aplicado, as correções por dia/posição dos que sobraram ficaram velhas
    if (appliedIds.size) findings = findings.map((f) => neutralizeStale(f, o.locale));

    // grava sob a trava, sobre o estado de agora (uma dispensa feita durante a revisão vale)
    const saved = await updateTripMeta({
      store: o.store,
      tripId: o.tripId,
      patch: (current) => {
        const review = current.review ?? emptyReview();
        const skip = new Set(review.dismissed);
        return { review: { ...review, findings: findings.filter((f) => !skip.has(f.id)), at: now.toISOString(), version } };
      },
    });
    return { findings: storedFindings(saved), applied, version };
  } finally {
    reviewing.delete(o.tripId);
  }
}

/** Dispensa um achado: o id entra em `dismissed` (os 200 mais recentes) e o achado sai da lista. */
export async function dismissFinding(o: { store: TripStore; tripId: string; id: string }): Promise<void> {
  await updateTripMeta({
    store: o.store,
    tripId: o.tripId,
    patch: (current) => {
      const review = current.review ?? emptyReview();
      const dismissed = [...review.dismissed.filter((d) => d !== o.id), o.id].slice(-MAX_DISMISSED);
      return { review: { ...review, findings: review.findings.filter((f) => f.id !== o.id), dismissed } };
    },
  });
}
