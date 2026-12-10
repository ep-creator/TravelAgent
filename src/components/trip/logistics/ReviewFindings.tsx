"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/client";
import type { ReviewFinding } from "@/lib/review/schema";
import { baseVersionFor, isStale } from "@/lib/review/stale";
import { describeOps } from "@/lib/trip/engine/labels";
import type { TripOp } from "@/lib/trip/engine/ops";
import { tripVersion, type Trip } from "@/lib/trip/schema";

/** Espera entre as buscas dos achados enquanto não há revisão (a montagem dispara uma em segundo plano). */
const POLL_MS = 30_000;
/** Quantas buscas depois da primeira, enquanto não há revisão: cobre o prazo da revisão (~4,5 min). */
const MAX_POLLS = 9;

/** Uma correção que a revisão aplicou sozinha: o rótulo do motor e o achado de onde veio. */
type AppliedFix = { label: string; id: string };
type ReviewData = { findings: ReviewFinding[]; at: string | null; version: number | null; applied: AppliedFix[]; appliedVersion: number | null };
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
  /** A revisão corrigiu algo sozinha e deixou uma linha de registro na conversa. */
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
        setData({ findings: body.findings ?? [], at, version: body.version ?? null, applied: body.applied ?? [], appliedVersion: body.appliedVersion ?? null });
        setReviewedKey(keyRef.current);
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
      setData({ findings, at: new Date().toISOString(), version: body.version ?? null, applied, appliedVersion: body.appliedVersion ?? null });
      setStaleMark(false);
      setReviewedKey(keyRef.current);
      if (applied.length) onLogged();
      showToast(tr.reviewed(findings.length), { ms: 4500 });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [tripId, showToast, onLogged, tr]);

  /** Dispensa no servidor e tira da lista; `quiet` não avisa a falha (o aviso da correção aplicada fica). */
  const dismissOnServer = useCallback(
    async (id: string, quiet = false) => {
      try {
        const res = await fetch(`/api/trips/${tripId}/review/dismiss`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? tr.dismissFailed);
        }
        setData((d) => (d ? { ...d, findings: d.findings.filter((f) => f.id !== id) } : d));
        return true;
      } catch (e) {
        if (!quiet) showToast(e instanceof Error ? e.message : tr.dismissFailed, { ms: 4500 });
        return false;
      }
    },
    [tripId, showToast, tr.dismissFailed],
  );

  const dismiss = useCallback(
    async (id: string) => {
      setPending(id);
      try {
        await dismissOnServer(id);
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
        if (r === "ok") await dismissOnServer(f.id, true);
      } finally {
        setPending(null);
      }
    },
    [reviewVersion, currentVersion, applyOps, dismissOnServer, tr.changedSince],
  );

  /** Esta correção (a única ou uma das opções) ficou para trás? */
  const staleOps = useCallback(
    (ops: TripOp[]) => isStale({ fix: ops }, { reviewVersion, tripVersion: currentVersion, appliedSince: staleMark }),
    [reviewVersion, currentVersion, staleMark],
  );

  return {
    findings: data?.findings ?? null,
    at: data?.at ?? null,
    running,
    pending,
    staleOps,
    // o que a revisão corrigiu sozinha, enquanto for a última mudança da viagem (o desfazer do servidor volta ela)
    applied: data && data.appliedVersion !== null && data.appliedVersion === currentVersion ? data.applied.map((a) => a.label) : [],
    structureChanged: !!data?.at && reviewedKey !== null && reviewedKey !== structureKey(trip),
    run,
    dismiss,
    apply,
  };
}

const SEVERITY_DOT: Record<ReviewFinding["severity"], string> = { high: "bg-warn", medium: "bg-ink-2", low: "bg-line-strong" };
const actionCls =
  "btn-press min-h-9 rounded-full border border-line-strong px-3.5 text-xs font-semibold text-ink hover:border-ink hover:bg-soft disabled:opacity-50";
const quietCls = "btn-press min-h-9 rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50";

/**
 * O bloco "Revisão do viajante experiente" da Logística: cada achado com o alvo (dia/base), a fonte e as ações
 * (aplicar a correção ou uma das opções, entendi, dispensar); o botão de revisar e o que a revisão corrigiu sozinha.
 * `busy`: outra escrita da viagem está em andamento. `onUndo`: o desfazer do servidor.
 */
export function ReviewFindings({ trip, review, busy, onUndo }: { trip: Trip; review: TripReview; busy: boolean; onUndo: () => void }) {
  const t = useT();
  const locale = useLocale();
  const tr = t.review;
  const tc = t.checks;
  const locked = busy || review.running || review.pending !== null;
  const baseName = (id?: string) => (id ? trip.frame?.bases.find((b) => b.id === id)?.name : undefined);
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
          {findings.map((f) => {
            const where = [f.day !== undefined ? tc.day(f.day) : undefined, baseName(f.baseId)].filter(Boolean).join(" · ");
            // a correção única e as opções, cada uma com o próprio "ficou para trás"
            const choices = [...(f.fix?.length ? [{ label: tr.apply, ops: f.fix }] : []), ...(f.options ?? [])];
            const fixable = f.action !== "warn" && choices.length > 0;
            return (
              <li key={f.id} className="border-b border-line py-3 text-[15px] last:border-b-0">
                <p className="flex items-baseline gap-2.5 leading-snug">
                  <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none translate-y-[-2px] rounded-full ${SEVERITY_DOT[f.severity]}`} />
                  <span className="min-w-0 text-ink-2">
                    <span className="sr-only">{tc.severity[f.severity]}: </span>
                    {where && <span className="mr-1.5 text-sm font-medium text-ink">{where}</span>}
                    {f.message}
                    {f.source && (
                      <>
                        {" "}
                        <a
                          href={f.source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={f.source.title}
                          aria-label={`${tr.source}: ${f.source.title || f.source.url} (${tr.newTab})`}
                          className="text-sm text-muted underline underline-offset-4 hover:text-ink"
                        >
                          {tr.source}
                        </a>
                      </>
                    )}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 pl-4">
                  {fixable && choices.some((c) => review.staleOps(c.ops)) && <span className="text-xs text-muted">{tr.stale}</span>}
                  {fixable &&
                    choices
                      .filter((c) => !review.staleOps(c.ops))
                      .map((c, i) => (
                        <button key={i} type="button" disabled={locked} onClick={() => void review.apply(f, c.ops)} className={`${actionCls} h-auto py-1.5 text-left`}>
                          {c.label}
                          {/* o que a correção faz, nas palavras do motor (o rótulo acima é o do modelo) */}
                          <span className="font-normal text-muted"> · {describeOps(c.ops, locale, baseName)}</span>
                        </button>
                      ))}
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => void review.dismiss(f.id)}
                    aria-label={`${f.action === "warn" ? tr.gotIt : tr.dismiss}: ${f.message}`}
                    className={f.action === "warn" ? actionCls : quietCls}
                  >
                    {f.action === "warn" ? tr.gotIt : tr.dismiss}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[15px] text-muted">{review.at ? tr.none : tr.intro}</p>
      )}
    </section>
  );
}
