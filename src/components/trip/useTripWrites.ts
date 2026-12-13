"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import type { TurnEffect } from "@/lib/chat/turn";
import { useT } from "@/lib/i18n/client";
import type { TripOp } from "@/lib/trip/engine/ops";
import { readNdjson } from "@/lib/trip/ndjson";
import { tripStage, tripVersion, type Trip } from "@/lib/trip/schema";

/** Eventos do NDJSON de `/ops` (o `message` vem do erro genérico do stream). */
type OpsEvent =
  | { type: "progress"; message?: string }
  | { type: "done"; trip: Trip }
  | { type: "error"; error?: string; message?: string; conflict?: boolean };

/**
 * As escritas da viagem na página dela: salvar, desfazer, conflito de versão, correção da revisão e fim de resposta da
 * agente, uma por vez. A viagem na tela e os avisos são da página; aqui se decide quando mudam.
 * `showWholeDay` (o mapa volta ao dia inteiro) e os avisos precisam ser estáveis (`useCallback`).
 */
export function useTripWrites(o: {
  trip: Trip;
  setTrip: (next: Trip) => void;
  showWholeDay: () => void;
  showToast: (msg: string, opts?: { ms?: number; canUndo?: boolean }) => void;
  showProgress: (msg: string) => void;
}) {
  const { trip, setTrip, showWholeDay, showToast, showProgress } = o;
  const router = useRouter();
  const t = useT();
  const tx = t.trip;
  const [patching, setPatching] = useState(false);

  // Uma escrita da viagem por vez (editar, desfazer, regra, troca, ajuste): duas com a mesma versão dariam um falso
  // conflito. A ref barra o segundo clique na hora; `patching` só desliga os botões na tela.
  const writingRef = useRef(false);
  const beginWrite = useCallback(() => {
    if (writingRef.current) return false;
    writingRef.current = true;
    setPatching(true);
    return true;
  }, []);
  const endWrite = useCallback(() => {
    writingRef.current = false;
    setPatching(false);
  }, []);
  // a última escrita da página terminou em conflito (quem abriu um painel fecha-o: a posição pode não valer mais)
  const conflictedRef = useRef(false);
  const writeLock = useMemo(() => ({ begin: beginWrite, end: endWrite }), [beginWrite, endWrite]);
  // cada escrita da página gravada deixa uma linha de registro na conversa: a gaveta relê o histórico
  const [chatHistoryKey, setChatHistoryKey] = useState(0);

  /**
   * Põe na tela a viagem lida ou gravada. Uma que não está pronta (desfeita até o rascunho, em outra aba) não tem dias
   * para desenhar: a página segue para a conversa dela e fica como estava até sair. Devolve se a viagem entrou.
   */
  const showTrip = useCallback(
    (next: Trip) => {
      if (tripStage(next) !== "ready") {
        router.replace(`/chat/${encodeURIComponent(next.id)}`);
        return false;
      }
      setTrip(next);
      return true;
    },
    [router, setTrip],
  );

  /** O pedido não chegou ou a resposta se perdeu: o erro do navegador vem em inglês técnico. */
  const connectionLost = useCallback((): never => {
    throw new Error(tx.connectionLost);
  }, [tx.connectionLost]);

  /** Busca a versão gravada da viagem e põe na tela (lança se a carga falhar). */
  const loadLatest = useCallback(async () => {
    const res = await fetch(`/api/trips/${trip.id}`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    if (showTrip((await res.json()) as Trip)) showWholeDay();
  }, [trip.id, showTrip, showWholeDay]);

  /**
   * Conflito (a viagem mudou em outra aba): carrega a versão atual e mostra a mensagem do servidor
   * ("carreguei a versão mais recente"); se a carga falhar, diz isso em vez de fingir que recarregou.
   */
  const reloadOnConflict = useCallback(
    async (message: string) => {
      try {
        await loadLatest();
        showToast(message, { ms: 6000 });
      } catch {
        showToast(tx.conflictReloadFailed, { ms: 8000 });
      }
    },
    [loadLatest, showToast, tx.conflictReloadFailed],
  );

  /**
   * Fim de uma resposta da agente na gaveta (ainda sob a trava de escrita): conflito segue o caminho da página;
   * uma gravação que deu certo recarrega a viagem, e uma mudança oferece o desfazer do servidor.
   */
  const onChatTurn = useCallback(
    async (effect: TurnEffect) => {
      if (effect.conflict !== undefined) {
        await reloadOnConflict(effect.conflict || tx.conflictFallback);
        return;
      }
      if (!effect.reload) return;
      try {
        await loadLatest();
      } catch {
        showToast(t.tripChat.reloadFailed, { ms: 8000 });
        return;
      }
      if (effect.last === "change") showToast(effect.labels.join(" ") || t.tripChat.changed, { ms: 6500, canUndo: true });
      else if (effect.last === "undo") showToast(tx.undone);
    },
    [reloadOnConflict, loadLatest, showToast, tx.conflictFallback, tx.undone, t.tripChat],
  );

  /**
   * Edição direta pelo motor (`/ops`, uma operação, com a versão que a tela conhece); o aviso oferece desfazer.
   * `toastMsg` pode ler a viagem nova (ex.: o nome do hotel achado). `long`: operação demorada (busca ou dias gerados
   * pela IA); o aviso mostra o progresso do NDJSON enquanto ela roda.
   * `at`: aplica um lote (ex.: a correção de um achado da revisão) sobre outra versão (`baseVersion`, a da revisão) e,
   * num conflito, recarrega uma vez e mostra `conflictMessage` no lugar do aviso genérico.
   */
  const patchTrip = useCallback(
    async (
      edit: TripOp | TripOp[],
      toastMsg: string | ((next: Trip) => string),
      allowUndo = true,
      long = false,
      at?: { baseVersion: number; conflictMessage: string },
    ) => {
      if (!beginWrite()) return false;
      conflictedRef.current = false;
      if (long) showProgress(t.logistics.working);
      const onConflict = async (message: string) => {
        conflictedRef.current = true;
        if (!at) return reloadOnConflict(message);
        await loadLatest().catch(() => undefined);
        showToast(at.conflictMessage, { ms: 7000 });
      };
      try {
        const res = await fetch(`/api/trips/${trip.id}/ops`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ baseVersion: at?.baseVersion ?? tripVersion(trip), ops: Array.isArray(edit) ? edit : [edit] }),
        }).catch(connectionLost);
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (res.status === 409) {
            await onConflict(body.error ?? tx.conflictFallback);
            return false;
          }
          throw new Error(body.error ?? tx.saveFailed);
        }
        let done: Trip | undefined;
        let failure: { message: string; conflict: boolean } | undefined;
        // o 1º progresso é o contador genérico do lote ("Operação 1 de 1…"): com uma operação só, o aviso fica no
        // "trabalhando"; os seguintes (etapas da geração dos dias) entram no lugar
        let progressSeen = 0;
        await readNdjson(res.body, (raw) => {
          const e = raw as OpsEvent;
          if (e.type === "progress" && long && e.message && progressSeen++ > 0) showProgress(e.message);
          if (e.type === "done") done = e.trip;
          if (e.type === "error") failure = { message: e.error ?? e.message ?? (e.conflict === true ? tx.conflictFallback : tx.saveFailed), conflict: e.conflict === true };
        }).catch(connectionLost);
        if (failure?.conflict) {
          await onConflict(failure.message);
          return false;
        }
        if (!done) throw new Error(failure?.message ?? tx.saveFailed);
        const next: Trip = done;
        setChatHistoryKey((k) => k + 1);
        if (!showTrip(next)) return false;
        showWholeDay();
        showToast(typeof toastMsg === "function" ? toastMsg(next) : toastMsg, { ms: allowUndo ? 5500 : 3500, canUndo: allowUndo });
        return true;
      } catch (e) {
        showToast(e instanceof Error ? e.message : tx.saveFailed, { ms: 4000 });
        return false;
      } finally {
        endWrite();
      }
    },
    [trip, beginWrite, endWrite, showToast, showProgress, showTrip, showWholeDay, reloadOnConflict, loadLatest, connectionLost, tx.saveFailed, tx.conflictFallback, t.logistics.working],
  );

  /** Desfazer do servidor: volta a versão anterior inteira; só avisa "desfeito" quando o servidor confirmou. */
  const handleUndo = useCallback(async () => {
    if (!beginWrite()) return;
    try {
      const res = await fetch(`/api/trips/${trip.id}/undo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseVersion: tripVersion(trip) }),
      }).catch(connectionLost);
      const body = (await res.json().catch(() => ({}))) as { trip?: Trip; error?: string };
      if (res.status === 409) {
        await reloadOnConflict(body.error ?? tx.conflictFallback);
        return;
      }
      if (!res.ok || !body.trip) throw new Error(body.error ?? tx.undoFailed);
      setChatHistoryKey((k) => k + 1);
      if (!showTrip(body.trip)) return;
      showWholeDay();
      showToast(tx.undone);
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.undoFailed, { ms: 4000 });
    } finally {
      endWrite();
    }
  }, [trip, beginWrite, endWrite, showToast, showTrip, showWholeDay, reloadOnConflict, connectionLost, tx.undoFailed, tx.conflictFallback, tx.undone]);

  /** Aplica a correção de um achado da revisão: o lote vai com a versão da revisão; um conflito tem aviso próprio. */
  const applyReviewOps = useCallback(
    async (ops: TripOp[], baseVersion: number, conflictMessage: string) => {
      conflictedRef.current = false;
      const ok = await patchTrip(ops, t.review.applied, true, true, { baseVersion, conflictMessage });
      return ok ? ("ok" as const) : conflictedRef.current ? ("conflict" as const) : ("failed" as const);
    },
    [patchTrip, t.review.applied],
  );
  const bumpChatHistory = useCallback(() => setChatHistoryKey((k) => k + 1), []);

  return {
    /** Há uma escrita em andamento: os botões da tela ficam desligados. */
    patching,
    writeLock,
    conflictedRef,
    loadLatest,
    patchTrip,
    handleUndo,
    applyReviewOps,
    onChatTurn,
    chatHistoryKey,
    bumpChatHistory,
  };
}
