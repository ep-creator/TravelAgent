"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { findingStatus, type FindingStatus } from "@/lib/review/chat";
import type { ReviewFinding } from "@/lib/review/schema";
import { baseVersionFor, isStale } from "@/lib/review/stale";
import type { TripOp } from "@/lib/trip/engine/ops";
import { tripVersion, type Trip } from "@/lib/trip/schema";
import { actionCls, FindingCard } from "./FindingCard";

/** Espera entre as buscas dos achados enquanto não há revisão (a montagem dispara uma em segundo plano). */
const POLL_MS = 30_000;
/** Quantas buscas depois da primeira, enquanto não há revisão: cobre o prazo da revisão (~4,5 min). */
const MAX_POLLS = 9;

/** Uma correção que a revisão aplicou sozinha: o rótulo do motor e o achado de onde veio. */
type AppliedFix = { label: string; id: string };
type ReviewData = {
  findings: ReviewFinding[];
  at: string | null;
  version: number | null;
  applied: AppliedFix[];
  appliedVersion: number | null;
  /** Ids resolvidos (aplicados, entendidos, corrigidos sozinhos) e ignorados: o cartão da conversa diz qual. */
  resolved: string[];
  ignored: string[];
  /** Os fechados ainda guardados (com "Reabrir") e a resposta citada nos fechados pela conversa (id → resposta). */
  closed: ReviewFinding[];
  answers: Record<string, string>;
};

/** A resposta do GET /review, com os padrões de uma viagem sem revisão. */
function fromBody(body: Partial<ReviewData>, at: string): ReviewData {
  return {
    findings: body.findings ?? [],
    at,
    version: body.version ?? null,
    applied: body.applied ?? [],
    appliedVersion: body.appliedVersion ?? null,
    resolved: body.resolved ?? [],
    ignored: body.ignored ?? [],
    closed: body.closed ?? [],
    answers: body.answers && typeof body.answers === "object" ? body.answers : {},
  };
}
export type { FindingStatus };
type ApplyResult = "ok" | "conflict" | "failed";

/** Bases (ordem e noites) e datas: quando mudam, a revisão ficou para trás e a página oferece revisar de novo. */
function structureKey(trip: Trip): string {
  const f = trip.frame;
  if (!f) return "";
  return JSON.stringify([f.bases.map((b) => [b.id, b.nights]), f.dates.start ?? null, f.dates.end ?? null]);
}

export type TripReview = ReturnType<typeof useTripReview>;

/**
 * Estado da revisão do viajante experiente na página da viagem: os achados vêm só de `GET /review` (validados lá),
 * buscados ao abrir e de novo a cada 30 s enquanto não houver revisão. `applyOps` é o `patchTrip` da TripView (trava,
 * conflito, desfazer). A correção por dia/posição vai com a versão da revisão e fica para trás (stale.ts) quando a viagem
 * muda ou outra é aplicada; a por base vai com a versão de agora e não fica. O que a revisão corrigiu sozinha (também
 * em segundo plano) vem do servidor e aparece com "desfazer" enquanto for a última mudança da viagem.
 * `enabled` desliga tudo (leitura, link compartilhado).
 */
export function useTripReview(o: {
  trip: Trip;
  enabled: boolean;
  loadLatest: () => Promise<void>;
  showToast: (msg: string, opts?: { ms?: number }) => void;
  applyOps: (ops: TripOp[], baseVersion: number, conflictMessage: string) => Promise<ApplyResult>;
  /** Uma revisão terminou ou chegou (pode ter deixado uma mensagem na conversa): a gaveta relê o histórico. */
  onLogged: () => void;
}) {
  const tr = useT().review;
  const { trip, enabled, loadLatest, showToast, applyOps, onLogged } = o;
  const tripId = trip.id;
  const [data, setData] = useState<ReviewData | null>(null);
  const [running, setRunning] = useState(false);
  // aplicou-se uma correção (ou houve conflito) desde que os achados chegaram: as por dia/posição ficaram para trás
  const [staleMark, setStaleMark] = useState(false);
  // o achado com uma ação em andamento (aplicar ou dispensar)
  const [pending, setPending] = useState<string | null>(null);
  // a estrutura da viagem quando os achados chegaram
  const [reviewedKey, setReviewedKey] = useState<string | null>(null);
  const runningRef = useRef(false);
  // já há achados na tela (lidos ou de uma revisão rodada aqui): as buscas de espera param
  const loadedRef = useRef(false);
  // a versão da revisão cuja viagem já foi recarregada (a revisão em segundo plano pode ter corrigido algo)
  const syncedRef = useRef<number | null>(null);
  // a estrutura da viagem de agora, para as respostas que chegam depois
  const keyRef = useRef(structureKey(trip));
  useEffect(() => {
    keyRef.current = structureKey(trip);
  });
  const onLoggedRef = useRef(onLogged);
  useEffect(() => {
    onLoggedRef.current = onLogged;
  });

  // ao abrir: busca os achados; sem revisão ainda, tenta de novo algumas vezes
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    const tick = async () => {
      const res = await fetch(`/api/trips/${tripId}/review`, { cache: "no-store" }).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as Partial<ReviewData> | null) : null;
      if (cancelled || loadedRef.current) return;
      const at = body?.at ?? null;
      if (body && at) {
        loadedRef.current = true;
        setData(fromBody(body, at));
        setReviewedKey(keyRef.current);
        // a revisão em segundo plano (depois da geração) pode ter chegado com a gaveta aberta
        if (polls > 0) onLoggedRef.current();
        return;
      }
      if (polls++ < MAX_POLLS) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, tripId]);

  // a revisão é mais nova que a viagem na tela (corrigiu algo sozinha em segundo plano): recarrega uma vez
  const reviewVersion = data?.version ?? null;
  const currentVersion = tripVersion(trip);
  useEffect(() => {
    if (reviewVersion === null || reviewVersion <= currentVersion || syncedRef.current === reviewVersion) return;
    syncedRef.current = reviewVersion;
    void loadLatest().catch(() => undefined);
  }, [reviewVersion, currentVersion, loadLatest]);

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      const res = await fetch(`/api/trips/${tripId}/review`, { method: "POST" }).catch(() => null);
      const body = (res ? await res.json().catch(() => ({})) : {}) as {
        findings?: ReviewFinding[];
        applied?: AppliedFix[];
        version?: number;
        appliedVersion?: number | null;
        error?: string;
      };
      if (!res?.ok) {
        showToast(body.error ?? tr.failed, { ms: 6000 });
        return;
      }
      const findings = body.findings ?? [];
      const applied = body.applied ?? [];
      syncedRef.current = null;
      loadedRef.current = true;
      setData((d) => ({
        findings,
        at: new Date().toISOString(),
        version: body.version ?? null,
        applied,
        appliedVersion: body.appliedVersion ?? null,
        // a revisão nova pode ter corrigido sozinha (resolvido); o resto se acerta na próxima leitura
        resolved: [...(d?.resolved ?? []), ...applied.map((a) => a.id)],
        ignored: d?.ignored ?? [],
        // a revisão nova não guarda os fechados da anterior
        closed: [],
        answers: d?.answers ?? {},
      }));
      setStaleMark(false);
      setReviewedKey(keyRef.current);
      // achado novo ou correção sozinha: o servidor deixou a mensagem da revisão na conversa
      onLogged();
      showToast(tr.reviewed(findings.length), { ms: 4500 });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [tripId, showToast, onLogged, tr]);

  /**
   * Dispensa no servidor e tira da lista; `resolved`: a correção dele foi aplicada (ou o aviso foi entendido): a
   * conversa diz "resolvido", não "ignorado". `quiet` não avisa a falha (o aviso da correção aplicada fica).
   */
  const dismissOnServer = useCallback(
    async (id: string, resolved = false, quiet = false) => {
      try {
        const res = await fetch(`/api/trips/${tripId}/review/dismiss`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(resolved ? { id, resolved: true } : { id }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? tr.dismissFailed);
        }
        setData((d) =>
          d
            ? {
                ...d,
                findings: d.findings.filter((f) => f.id !== id),
                closed: [...d.closed.filter((f) => f.id !== id), ...d.findings.filter((f) => f.id === id)],
                ignored: resolved ? d.ignored.filter((x) => x !== id) : [...d.ignored.filter((x) => x !== id), id],
                resolved: resolved ? [...d.resolved.filter((x) => x !== id), id] : d.resolved.filter((x) => x !== id),
              }
            : d,
        );
        return true;
      } catch (e) {
        if (!quiet) showToast(e instanceof Error ? e.message : tr.dismissFailed, { ms: 4500 });
        return false;
      }
    },
    [tripId, showToast, tr.dismissFailed],
  );

  /** Ignora um achado; `acknowledged`: o "Entendi" de um aviso (a conversa diz "resolvido", não "ignorado"). */
  const dismiss = useCallback(
    async (id: string, acknowledged = false) => {
      setPending(id);
      try {
        await dismissOnServer(id, acknowledged);
      } finally {
        setPending(null);
      }
    },
    [dismissOnServer],
  );

  const apply = useCallback(
    async (f: ReviewFinding, ops: TripOp[]) => {
      // por dia/posição: a versão da revisão (o motor recusa se a viagem mudou); por base: a de agora
      const baseVersion = baseVersionFor(ops, { reviewVersion, tripVersion: currentVersion });
      if (baseVersion === null) return;
      setPending(f.id);
      try {
        const r = await applyOps(ops, baseVersion, tr.changedSince);
        // aplicada ou em conflito, as outras correções por dia/posição ficaram para trás
        if (r !== "failed") setStaleMark(true);
        if (r === "ok") await dismissOnServer(f.id, true, true);
      } finally {
        setPending(null);
      }
    },
    [reviewVersion, currentVersion, applyOps, dismissOnServer, tr.changedSince],
  );

  /**
   * Relê os achados do servidor (a agente fechou um na conversa): cartões e indicadores se acertam. Mantém o "ficou
   * para trás" de agora (a versão da revisão não muda ao fechar um achado).
   */
  const refresh = useCallback(async () => {
    const res = await fetch(`/api/trips/${tripId}/review`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as Partial<ReviewData> | null) : null;
    if (!body?.at) return;
    loadedRef.current = true;
    setData(fromBody(body, body.at));
  }, [tripId]);

  /**
   * Reabre um achado fechado (ignorado, entendido, aplicado, resolvido pela conversa): o servidor o tira dos fechados
   * e a tela relê os achados, para cartões, indicadores e Logística voltarem juntos.
   */
  const reopen = useCallback(
    async (id: string) => {
      setPending(id);
      try {
        const res = await fetch(`/api/trips/${tripId}/review/reopen`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        }).catch(() => null);
        if (!res?.ok) {
          const body = (res ? await res.json().catch(() => ({})) : {}) as { error?: string };
          showToast(body.error ?? tr.reopenFailed, { ms: 4500 });
          return;
        }
        await refresh();
      } finally {
        setPending(null);
      }
    },
    [tripId, refresh, showToast, tr.reopenFailed],
  );

  /** Esta correção (a única ou uma das opções) ficou para trás? */
  const staleOps = useCallback(
    (ops: TripOp[]) => isStale({ fix: ops }, { reviewVersion, tripVersion: currentVersion, appliedSince: staleMark }),
    [reviewVersion, currentVersion, staleMark],
  );

  /** O estado de um achado citado na conversa; `null` enquanto os achados não chegaram. */
  const statusOf = useCallback(
    (id: string): FindingStatus | null => {
      if (!data) return null;
      return findingStatus(id, { open: data.findings, resolved: data.resolved, ignored: data.ignored });
    },
    [data],
  );

  /** A resposta citada pela agente ao fechar o achado pela conversa ("" sem citação); `undefined` se não foi ela. */
  const answerOf = useCallback((id: string): string | undefined => data?.answers[id], [data]);

  return {
    findings: data?.findings ?? null,
    /** Os fechados da última revisão ainda guardados (a Logística os mostra com "Reabrir"). */
    closed: data?.closed ?? [],
    statusOf,
    answerOf,
    /** A versão do que a revisão corrigiu sozinha, enquanto for a última mudança da viagem (o desfazer vale). */
    liveAppliedVersion: data && data.appliedVersion !== null && data.appliedVersion === currentVersion ? currentVersion : null,
    at: data?.at ?? null,
    running,
    pending,
    staleOps,
    // o que a revisão corrigiu sozinha, enquanto for a última mudança da viagem (o desfazer do servidor volta ela)
    applied: data && data.appliedVersion !== null && data.appliedVersion === currentVersion ? data.applied.map((a) => a.label) : [],
    structureChanged: !!data?.at && reviewedKey !== null && reviewedKey !== structureKey(trip),
    run,
    refresh,
    dismiss,
    apply,
    reopen,
  };
}

/**
 * O bloco "Revisão do viajante experiente" da Logística: cada achado com o alvo (dia/base), a fonte e as ações
 * (aplicar a correção ou uma das opções, entendi, dispensar); o botão de revisar e o que a revisão corrigiu sozinha.
 * `busy`: outra escrita da viagem está em andamento. `onUndo`: o desfazer do servidor.
 */
export function ReviewFindings({ trip, review, busy, onUndo }: { trip: Trip; review: TripReview; busy: boolean; onUndo: () => void }) {
  const t = useT();
  const tr = t.review;
  const locked = busy || review.running || review.pending !== null;
  const findings = review.findings ?? [];

  return (
    <section className="border-t border-line pt-5 print:hidden" aria-busy={review.running || undefined}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{tr.title}</h3>
        {!review.structureChanged && (
          <button type="button" disabled={locked} onClick={() => void review.run()} className={actionCls}>
            {review.running ? tr.running : tr.run}
          </button>
        )}
      </div>

      {review.structureChanged && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-2">
          {tr.rerunAsk}
          <button type="button" disabled={locked} onClick={() => void review.run()} className={actionCls}>
            {review.running ? tr.running : tr.rerun}
          </button>
        </p>
      )}

      {review.applied.length > 0 && (
        <p className="mb-3 text-sm text-ink-2">
          {tr.fixedAlone(review.applied.join(" "))}{" "}
          <button type="button" disabled={locked} onClick={onUndo} className="font-semibold text-ink underline underline-offset-4 disabled:opacity-50">
            {t.trip.undo}
          </button>
        </p>
      )}

      {findings.length > 0 ? (
        <ul className="flex flex-col">
          {findings.map((f) => (
            <li key={f.id} className="border-b border-line last:border-b-0">
              <FindingCard trip={trip} review={review} locked={locked} finding={f} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[15px] text-muted">{review.at ? tr.none : tr.intro}</p>
      )}

      {review.closed.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.12em] text-muted hover:text-ink">
            {tr.closed} ({review.closed.length})
          </summary>
          <ul className="flex flex-col">
            {review.closed.map((f) => (
              <li key={f.id} className="border-b border-line last:border-b-0">
                <FindingCard trip={trip} review={review} locked={locked} finding={f} status={review.statusOf(f.id)} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
