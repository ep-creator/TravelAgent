"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import type { ReviewFinding } from "@/lib/review/schema";
import type { TripOp } from "@/lib/trip/engine/ops";
import { tripVersion, type Trip } from "@/lib/trip/schema";

/** Espera entre as buscas dos achados enquanto não há revisão (a montagem dispara uma em segundo plano). */
const POLL_MS = 30_000;
/** Quantas buscas depois da primeira, enquanto não há revisão: cobre o prazo da revisão (~4,5 min). */
const MAX_POLLS = 9;

type ReviewData = { findings: ReviewFinding[]; at: string | null; version: number | null };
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
 * conflito, desfazer): a correção vai com a versão da revisão. Depois de aplicar uma, as outras correções ficam para
 * trás (índices e versão velhos) e só voltam numa nova revisão. `enabled` desliga tudo (leitura, link compartilhado).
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
  // rótulos do que a última revisão rodada nesta página corrigiu sozinha
  const [applied, setApplied] = useState<string[]>([]);
  // as correções em aberto ficaram para trás (aplicou-se uma, ou houve conflito)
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
        setData({ findings: body.findings ?? [], at, version: body.version ?? null });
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
        applied?: { label: string }[];
        version?: number;
        error?: string;
      };
      if (!res?.ok) {
        showToast(body.error ?? tr.failed, { ms: 6000 });
        return;
      }
      const findings = body.findings ?? [];
      const labels = (body.applied ?? []).map((c) => c.label);
      syncedRef.current = null;
      loadedRef.current = true;
      setData({ findings, at: new Date().toISOString(), version: body.version ?? null });
      setApplied(labels);
      setStaleMark(false);
      setReviewedKey(keyRef.current);
      if (labels.length) onLogged();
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
      if (reviewVersion === null) return;
      setPending(f.id);
      try {
        const r = await applyOps(ops, reviewVersion, tr.changedSince);
        // aplicada ou em conflito, as outras correções (índices e versão da revisão) ficaram para trás
        if (r !== "failed") setStaleMark(true);
        if (r === "ok") await dismissOnServer(f.id, true);
      } finally {
        setPending(null);
      }
    },
    [reviewVersion, applyOps, dismissOnServer, tr.changedSince],
  );

  return {
    findings: data?.findings ?? null,
    at: data?.at ?? null,
    running,
    pending,
    // sem versão (revisão antiga) ou com a viagem em outra versão, as correções não valem mais
    stale: staleMark || reviewVersion === null || reviewVersion !== currentVersion,
    // o que a revisão corrigiu sozinha, enquanto for a última mudança da viagem (o desfazer do servidor volta ela)
    applied: reviewVersion !== null && reviewVersion === currentVersion ? applied : [],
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
            const fixable = f.action !== "warn" && ((f.fix?.length ?? 0) > 0 || (f.options?.length ?? 0) > 0);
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
                  {fixable && review.stale && <span className="text-xs text-muted">{tr.stale}</span>}
                  {fixable && !review.stale && f.fix && f.fix.length > 0 && (
                    <button type="button" disabled={locked} onClick={() => void review.apply(f, f.fix!)} className={actionCls}>
                      {tr.apply}
                    </button>
                  )}
                  {fixable &&
                    !review.stale &&
                    (f.options ?? []).map((opt, i) => (
                      <button key={i} type="button" disabled={locked} onClick={() => void review.apply(f, opt.ops)} className={actionCls}>
                        {opt.label}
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
