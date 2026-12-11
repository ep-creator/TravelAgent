import type { LanguageModel } from "ai";
import { logReview } from "@/lib/chat/screen-log";
import type { Locale } from "@/lib/i18n/locale";
import type { OpChange, TripOp } from "@/lib/trip/engine/ops";
import { TripOpError } from "@/lib/trip/engine/ops";
import { runOps, updateTripMeta } from "@/lib/trip/engine/service";
import { tripStage, tripVersion, type ReviewState } from "@/lib/trip/schema";
import type { TripStore } from "@/lib/trip/store";
import { autoBatch } from "./policy";
import { runReview } from "./run";
import { closedFindings, storedFindings, type ReviewFinding } from "./schema";
import { MAX_RUNS_PER_DAY, REVIEW_TEXT } from "./service.text";
import { findingOps, usesIndex } from "./stale";

// a leitura validada mora no esquema (o resumo do agente também a usa); fica exportada aqui para as rotas
export { closedFindings, storedFindings, MAX_RUNS_PER_DAY };

/** Ids dispensados guardados (os mais recentes). */
export const MAX_DISMISSED = 200;
/** Ids de achados já corrigidos sozinhos guardados (os mais recentes). */
export const MAX_AUTO_APPLIED = 200;

/** Uma correção automática aplicada: o rótulo do motor e o achado de onde veio. */
export type AppliedFix = { label: string; id: string };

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

const runsToday = (review: ReviewState | undefined, today: string) => (review?.runs.date === today ? review.runs.count : 0);

const STALE = { pt: " (revise de novo para corrigir)", en: " (review again to fix)" } satisfies Record<Locale, string>;

/**
 * Depois de um lote aplicado, as correções por dia/posição (usesIndex, stale.ts) de um achado `ask` ficaram velhas e
 * saem: a correção única e cada opção, uma a uma. Sobrando alguma por base, o achado segue `ask`; sem nada, vira
 * `warn` sem correção, com o aviso de revisar de novo (o id fica).
 */
export function neutralizeStale(f: ReviewFinding, locale: Locale): ReviewFinding {
  if (f.action !== "ask" || !usesIndex(findingOps(f))) return f;
  const { fix, options, ...rest } = f;
  const keptFix = fix && fix.length && !usesIndex(fix) ? fix : undefined;
  const keptOptions = (options ?? []).filter((o) => !usesIndex(o.ops));
  if (keptFix || keptOptions.length)
    return { ...rest, ...(keptFix ? { fix: keptFix } : {}), ...(keptOptions.length ? { options: keptOptions } : {}) };
  return { ...rest, action: "warn", message: rest.message.slice(0, 400 - STALE[locale].length) + STALE[locale] };
}

const emptyReview = (): ReviewState => ({ findings: [], at: "", dismissed: [], runs: { date: "", count: 0 } });

/**
 * Revisa a viagem pronta: IA (runReview), aplica num único lote (source "auto") as correções `auto` e guarda o resto.
 * Entram no lote só as que não mexem no mesmo dia e as que nunca foram aplicadas sozinhas (autoBatch); as outras
 * viram `ask`. Se o lote falhar (conflito, erro do motor), nada é aplicado e esses achados viram `ask`, com a mesma
 * correção. O que foi aplicado fica guardado (`applied`, `appliedVersion`) para a tela mostrar e desfazer, e os ids
 * entram em `autoApplied`.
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
}): Promise<{ findings: ReviewFinding[]; applied: AppliedFix[]; version: number; appliedVersion: number | null }> {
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

    // as correções `auto` que podem ir juntas, num só lote: tudo ou nada
    const batched = autoBatch(found, { autoApplied: trip.review?.autoApplied });
    const autos = batched.filter((f) => f.action === "auto");
    let applied: AppliedFix[] = [];
    let appliedIds = new Set<string>();
    let version = startVersion;
    let appliedVersion: number | null = null;
    if (autos.length) {
      const ops: TripOp[] = autos.flatMap((f) => f.fix ?? []);
      // de que achado veio cada operação (o motor devolve um rótulo por operação, na ordem)
      const owner = autos.flatMap((f) => (f.fix ?? []).map(() => f.id));
      try {
        const r = await runOps({ store: o.store, tripId: o.tripId, baseVersion: startVersion, ops, source: "auto", ctx: { signal: o.signal } });
        applied = r.changes.map((c: OpChange, i) => ({ label: c.label, id: owner[i] ?? owner[owner.length - 1] }));
        appliedIds = new Set(autos.map((f) => f.id));
        version = tripVersion(r.trip);
        appliedVersion = version;
      } catch (e) {
        o.signal?.throwIfAborted();
        console.warn("[review] lote automático não aplicado; os achados viram pergunta", (e as Error)?.message ?? e);
      }
    }
    // o id fica o mesmo (a política já o calculou); só a ação muda
    let findings = batched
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
        const before = (review.autoApplied ?? []).filter((id) => !appliedIds.has(id));
        const { appliedVersion: _old, ...rest } = review;
        void _old;
        return {
          review: {
            ...rest,
            findings: findings.filter((f) => !skip.has(f.id)),
            at: now.toISOString(),
            version,
            applied,
            ...(appliedVersion !== null ? { appliedVersion } : {}),
            autoApplied: [...before, ...appliedIds].slice(-MAX_AUTO_APPLIED),
          },
        };
      },
    });
    const open = storedFindings(saved);
    // a conversa ganha uma mensagem quando há achado novo (que não estava aberto antes) ou correção automática
    const before = new Set(storedFindings(trip).map((f) => f.id));
    if (applied.length || open.some((f) => !before.has(f.id))) {
      await logReview(
        o.tripId,
        saved.lang,
        { version, ids: open.map((f) => f.id), texts: open.map((f) => f.message), ...(applied.length ? { applied: applied.map((a) => a.label) } : {}) },
        { ask: open.filter((f) => f.action === "ask").length, warn: open.filter((f) => f.action === "warn").length },
      );
    }
    return { findings: open, applied, version, appliedVersion };
  } finally {
    reviewing.delete(o.tripId);
  }
}

/** Teto da resposta do viajante guardada com o achado fechado pela conversa. */
export const MAX_ANSWER = 200;

/**
 * A resposta citada pela agente, pronta para guardar: numa linha só (sem controles nem quebras), sem as aspas
 * angulares da tela e cortada no teto. É só texto para a tela; nunca volta ao modelo.
 */
export function flattenAnswer(s: string): string {
  return s
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/[«»]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ANSWER)
    .trim();
}

/**
 * Fecha um achado: o id entra em `dismissed` (os 200 mais recentes); o achado continua guardado até a próxima revisão
 * (para poder ser reaberto), mas sai dos abertos (storedFindings). `resolved`: saiu porque a correção foi aplicada ou o
 * aviso foi entendido (entra também em `resolved`, para a conversa mostrar "resolvido" e não "ignorado"). `answer`:
 * fechado pela conversa (resolveFinding), com a resposta do viajante que a agente citou (entra em `byChat`).
 */
export async function dismissFinding(o: { store: TripStore; tripId: string; id: string; resolved?: boolean; answer?: string }): Promise<void> {
  await updateTripMeta({
    store: o.store,
    tripId: o.tripId,
    patch: (current) => {
      const review = current.review ?? emptyReview();
      const dismissed = [...review.dismissed.filter((d) => d !== o.id), o.id].slice(-MAX_DISMISSED);
      // `resolved` é sempre parte de `dismissed` (e `byChat` de `resolved`): o id que sai pelo teto sai também daqui
      const kept = new Set(dismissed);
      const resolved = (review.resolved ?? []).filter((d) => d !== o.id && kept.has(d));
      const byResolved = o.resolved || o.answer !== undefined;
      if (byResolved) resolved.push(o.id);
      const keptResolved = new Set(resolved);
      const byChat = (review.byChat ?? []).filter((b) => b.id !== o.id && keptResolved.has(b.id));
      if (o.answer !== undefined) byChat.push({ id: o.id, answer: flattenAnswer(o.answer) });
      return {
        review: {
          ...review,
          dismissed,
          ...(resolved.length || review.resolved ? { resolved } : {}),
          ...(byChat.length || review.byChat ? { byChat } : {}),
        },
      };
    },
  });
}

/**
 * Reabre um achado fechado (ignorado, entendido, aplicado, resolvido pela conversa ou corrigido sozinho): o id sai de
 * `dismissed`, `resolved`, `byChat` e `autoApplied`, sob a trava e sem versão nova. Devolve se o achado ainda está
 * guardado: se está, volta aberto (o cartão ganha os botões de novo, com as regras de "ficou para trás"); se não está
 * (uma revisão depois já não o trouxe), só volta a poder ser apontado pela próxima revisão.
 */
export async function reopenFinding(o: { store: TripStore; tripId: string; id: string }): Promise<{ stored: boolean }> {
  const saved = await updateTripMeta({
    store: o.store,
    tripId: o.tripId,
    patch: (current) => {
      const review = current.review ?? emptyReview();
      const drop = (ids: string[] | undefined) => ids?.filter((d) => d !== o.id);
      const byChat = review.byChat?.filter((b) => b.id !== o.id);
      const autoApplied = drop(review.autoApplied);
      const resolved = drop(review.resolved);
      return {
        review: {
          ...review,
          dismissed: review.dismissed.filter((d) => d !== o.id),
          ...(resolved ? { resolved } : {}),
          ...(byChat ? { byChat } : {}),
          ...(autoApplied ? { autoApplied } : {}),
        },
      };
    },
  });
  return { stored: storedFindings(saved).some((f) => f.id === o.id) };
}

/** As respostas citadas nos achados fechados pela conversa (id → resposta; "" quando a agente não citou). */
export function chatAnswers(review: ReviewState | undefined): Record<string, string> {
  if (!review) return {};
  const resolved = new Set(resolvedIds(review));
  return Object.fromEntries((review.byChat ?? []).filter((b) => resolved.has(b.id)).map((b) => [b.id, b.answer]));
}

/** Os ids que o viajante ignorou (dispensou sem aplicar a correção): a conversa os mostra como "ignorado". */
export function ignoredIds(review: ReviewState | undefined): string[] {
  if (!review) return [];
  const resolved = new Set(review.resolved ?? []);
  return review.dismissed.filter((id) => !resolved.has(id));
}

/**
 * Os ids resolvidos: correção aplicada ou aviso entendido (`resolved`, sempre parte de `dismissed`) e os corrigidos
 * sozinhos (`autoApplied`). A conversa os mostra como "resolvido".
 * Uma correção sozinha desfeita continua "resolvido": `autoApplied` guarda o id de propósito (para não reaplicar
 * sozinho o que o viajante desfez) e o desfazer não fala com a revisão; a próxima revisão que achar o ponto de novo
 * o traz como `ask`, aberto, e o cartão novo vale.
 */
export function resolvedIds(review: ReviewState | undefined): string[] {
  if (!review) return [];
  const dismissed = new Set(review.dismissed);
  return [...new Set([...(review.resolved ?? []).filter((id) => dismissed.has(id)), ...(review.autoApplied ?? [])])];
}
