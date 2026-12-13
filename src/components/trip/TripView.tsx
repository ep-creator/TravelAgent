"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { focusOf } from "@/lib/map/focus";
import type { MapPoint } from "@/lib/map/points";
import { useMapMode } from "@/lib/map/view";
import type { TurnEffect } from "@/lib/chat/turn";
import type { Place } from "@/lib/tools/places";
import { checkTrip } from "@/lib/trip/rules/checks";
import { countByBase, countByDay, firstFindingAt } from "@/lib/review/chat";
import { dayMapPoints } from "@/lib/trip/display/dayview";
import type { TripOp } from "@/lib/trip/engine/ops";
import { readNdjson } from "@/lib/trip/ndjson";
import { tripStage, tripVersion, type Trip } from "@/lib/trip/schema";
import { tripSubtitle } from "@/lib/trip/display/view";
import { localeOrDefault } from "@/lib/i18n/locale";
import { getDict } from "@/lib/i18n/dict";
import { nextZoom } from "@/lib/trip/display/zoom";
import { PlacePhoto } from "../PlacePhoto";
import { useLocale, useT } from "@/lib/i18n/client";
import { SiteHeader } from "../SiteHeader";
import { DayTimeline } from "./DayTimeline";
import { Logistics } from "./Logistics";
import { ReviewFindings, useTripReview } from "./logistics/ReviewFindings";
import { Overview } from "./Overview";

const SwapPanel = dynamic(() => import("./SwapPanel").then((m) => m.SwapPanel), { ssr: false });
const TripChat = dynamic(() => import("./TripChat").then((m) => m.TripChat), { ssr: false });


type Tab = "roteiro" | "visao";

/** Eventos do NDJSON de `/ops` (o `message` vem do erro genérico do stream). */
type OpsEvent =
  | { type: "progress"; message?: string }
  | { type: "done"; trip: Trip }
  | { type: "error"; error?: string; message?: string; conflict?: boolean };

/** Na lista de dias, a Logística vem antes do dia 1 (só em viagem com esqueleto). */
const LOGISTICS = 0;

/** Pinos da Logística: as bases, numeradas na ordem da rota. */
function basePoints(trip: Trip): MapPoint[] {
  return (trip.frame?.bases ?? []).map((b, i) => ({ id: `base:${b.id}`, name: b.name, latitude: b.latitude, longitude: b.longitude, label: String(i + 1) }));
}

type TripViewProps = { initialTrip: Trip; readOnly?: boolean; chat?: boolean };

/**
 * `chat`: mostra a gaveta da conversa (desligada no link compartilhado; nunca aparece em `readOnly`).
 * Só a viagem pronta tem dias para mostrar: um rascunho (entrevista, esqueleto) que chegue aqui segue para a conversa
 * (a página do servidor já o desvia; isto é a rede de segurança) e nada é desenhado.
 */
export function TripView(props: TripViewProps) {
  if (tripStage(props.initialTrip) !== "ready") return <ToChat id={props.initialTrip.id} go={!props.readOnly} />;
  return <ReadyTripView {...props} />;
}

/** Leva o rascunho para a conversa dele (`go`; quem só lê não tem conversa) sem desenhar nada. */
function ToChat({ id, go }: { id: string; go: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (go) router.replace(`/chat/${encodeURIComponent(id)}`);
  }, [go, id, router]);
  return null;
}

function ReadyTripView({ initialTrip, readOnly = false, chat = true }: TripViewProps) {
  const router = useRouter();
  const locale = useLocale();
  const t = useT();
  const tx = t.trip;
  const [trip, setTrip] = useState(initialTrip);
  // o que se grava na viagem segue o idioma dela (sem lang = português), não o da tela
  const contentT = getDict(localeOrDefault(trip.lang)).trip;
  const [renamingTrip, setRenamingTrip] = useState(false);
  const [tripTitleDraft, setTripTitleDraft] = useState("");
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState(false);
  const [managingTrip, setManagingTrip] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMapOpen, setMobileMapOpen] = useState(true);
  const [tab, setTab] = useState<Tab>("roteiro");
  // viagem com esqueleto abre na Logística; as antigas, no dia 1
  const [dayN, setDayN] = useState(initialTrip.frame ? LOGISTICS : 1);
  const [activeId, setActiveId] = useState<string>();
  // atividade em foco no mapa (clique na linha do tempo)
  const [zoomTo, setZoomTo] = useState<string>();
  const [swapAt, setSwapAt] = useState<{ day: number; index: number } | null>(null);
  const [addingStop, setAddingStop] = useState(false);
  const [patching, setPatching] = useState(false);
  // a gaveta da conversa monta no primeiro clique e fica montada (a resposta continua com ela fechada)
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMounted, setChatMounted] = useState(false);
  const showChat = chat && !readOnly;
  const toggleChat = () => {
    setChatMounted(true);
    setChatOpen((v) => !v);
    setMobileMenuOpen(false);
  };
  // a agente está respondendo e segura a trava de escrita (as travas da página ficam desligadas): o botão avisa
  const [agentWorking, setAgentWorking] = useState(false);
  // pedido de texto pronto no campo da gaveta (ajustar um dia): abre a gaveta e preenche
  const [chatPrefill, setChatPrefill] = useState<{ text: string; nonce: number } | undefined>();
  const openChatWith = (text: string) => {
    setChatMounted(true);
    setChatOpen(true);
    setMobileMenuOpen(false);
    setChatPrefill((p) => ({ text, nonce: (p?.nonce ?? 0) + 1 }));
  };
  // indicador da revisão (dia/base): abre a gaveta e rola até o cartão do achado
  const [chatFocus, setChatFocus] = useState<{ id: string; nonce: number } | undefined>();
  const openReviewAt = (id: string | undefined) => {
    if (!id) return;
    setChatMounted(true);
    setChatOpen(true);
    setMobileMenuOpen(false);
    setChatFocus((f) => ({ id, nonce: (f?.nonce ?? 0) + 1 }));
  };
  const [toast, setToast] = useState<{ msg: string; canUndo?: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((msg: string, opts?: { ms?: number; canUndo?: boolean }) => {
    setToast({ msg, canUndo: opts?.canUndo });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), opts?.ms ?? 3500);
  }, []);
  /** Aviso de operação em andamento: fica até a resposta (sem prazo e sem desfazer). */
  const showProgress = useCallback((msg: string) => {
    clearTimeout(toastTimer.current);
    setToast({ msg });
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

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
    [router],
  );

  /** Busca a versão gravada da viagem e põe na tela (lança se a carga falhar). */
  const loadLatest = useCallback(async () => {
    const res = await fetch(`/api/trips/${trip.id}`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    if (showTrip((await res.json()) as Trip)) setZoomTo(undefined);
  }, [trip.id, showTrip]);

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
  // o `refresh` da revisão (o hook vem depois, porque usa o patchTrip): a agente fechou um achado na conversa
  const reviewRefreshRef = useRef<() => Promise<void>>(async () => undefined);
  const onChatTurn = useCallback(
    async (effect: TurnEffect) => {
      if (effect.review) void reviewRefreshRef.current().catch(() => undefined);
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
        });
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
        });
        if (failure?.conflict) {
          await onConflict(failure.message);
          return false;
        }
        if (!done) throw new Error(failure?.message ?? tx.saveFailed);
        const next: Trip = done;
        setChatHistoryKey((k) => k + 1);
        if (!showTrip(next)) return false;
        setZoomTo(undefined);
        showToast(typeof toastMsg === "function" ? toastMsg(next) : toastMsg, { ms: allowUndo ? 5500 : 3500, canUndo: allowUndo });
        return true;
      } catch (e) {
        showToast(e instanceof Error ? e.message : tx.saveFailed, { ms: 4000 });
        return false;
      } finally {
        endWrite();
      }
    },
    [trip, beginWrite, endWrite, showToast, showProgress, showTrip, reloadOnConflict, loadLatest, tx.saveFailed, tx.conflictFallback, t.logistics.working],
  );

  /** Desfazer do servidor: volta a versão anterior inteira; só avisa "desfeito" quando o servidor confirmou. */
  const handleUndo = useCallback(async () => {
    if (!beginWrite()) return;
    try {
      const res = await fetch(`/api/trips/${trip.id}/undo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseVersion: tripVersion(trip) }),
      });
      const body = (await res.json().catch(() => ({}))) as { trip?: Trip; error?: string };
      if (res.status === 409) {
        await reloadOnConflict(body.error ?? tx.conflictFallback);
        return;
      }
      if (!res.ok || !body.trip) throw new Error(body.error ?? tx.undoFailed);
      setChatHistoryKey((k) => k + 1);
      if (!showTrip(body.trip)) return;
      setZoomTo(undefined);
      showToast(tx.undone);
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.undoFailed, { ms: 4000 });
    } finally {
      endWrite();
    }
  }, [trip, beginWrite, endWrite, showToast, showTrip, reloadOnConflict, tx.undoFailed, tx.conflictFallback, tx.undone]);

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
  // a revisão do viajante experiente: só para quem edita (fora do link compartilhado e da leitura)
  const review = useTripReview({ trip, enabled: showChat, loadLatest, showToast, applyOps: applyReviewOps, onLogged: bumpChatHistory });
  useEffect(() => {
    reviewRefreshRef.current = review.refresh;
  }, [review.refresh]);

  // achados abertos da revisão por dia e por base: o indicador que abre o cartão na conversa (só para quem edita)
  const reviewOpen = useMemo(() => (showChat ? (review.findings ?? []) : []), [showChat, review.findings]);
  const reviewByDay = useMemo(() => countByDay(reviewOpen), [reviewOpen]);
  const reviewByBase = useMemo(() => countByBase(reviewOpen), [reviewOpen]);

  const byId = useMemo(() => new Map(trip.places.map((p) => [p.id, p])), [trip.places]);
  // achados por dia, para o selo da linha do tempo (a lista completa fica na Logística)
  const findingsByDay = useMemo(() => {
    const m = new Map<number, number>();
    for (const f of checkTrip(trip, locale)) if (f.day !== undefined) m.set(f.day, (m.get(f.day) ?? 0) + 1);
    return m;
  }, [trip, locale]);
  const showLogistics = !!trip.frame && dayN === LOGISTICS;
  const day = trip.days.find((d) => d.n === dayN) ?? trip.days[0];
  const [hoveredPoolPlace, setHoveredPoolPlace] = useState<Place | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scheduleHover = useCallback((id?: string, poolPlace?: Place | null) => {
    clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(
      () => {
        if (poolPlace !== undefined) setHoveredPoolPlace(poolPlace);
        setActiveId(id);
      },
      id ? 180 : 100,
    );
  }, []);
  useEffect(() => () => clearTimeout(hoverTimerRef.current), []);

  const points = useMemo(() => {
    const base = showLogistics ? basePoints(trip) : dayMapPoints(trip, day);
    if (!showLogistics && hoveredPoolPlace && !base.some((p) => p.id === hoveredPoolPlace.id)) {
      return [
        ...base,
        {
          id: hoveredPoolPlace.id,
          name: hoveredPoolPlace.name,
          latitude: hoveredPoolPlace.latitude,
          longitude: hoveredPoolPlace.longitude,
          offRoute: true,
        },
      ];
    }
    return base;
  }, [trip, day, showLogistics, hoveredPoolPlace]);
  const dest = trip.profile.destination;

  useMapMode({
    mode: "panel",
    slot: "trip-map trip-map-mobile",
    points: tab === "roteiro" ? points : undefined,
    route: tab === "roteiro",
    routeMode: showLogistics ? "road" : "straight",
    view3d: tab === "roteiro" && !showLogistics,
    activeId,
    zoomTo: tab === "roteiro" ? zoomTo : undefined,
    focus: dest && (tab !== "roteiro" || !points.length) ? focusOf(dest) : undefined,
  });

  // trocar de dia ou de aba volta ao dia inteiro; Esc também
  const pickDay = (n: number) => {
    clearTimeout(hoverTimerRef.current);
    setHoveredPoolPlace(null);
    setActiveId(undefined);
    setDayN(n);
    setAddingStop(false);
    setZoomTo(undefined);
  };
  const pickTab = (t: Tab) => {
    clearTimeout(hoverTimerRef.current);
    setHoveredPoolPlace(null);
    setActiveId(undefined);
    setTab(t);
    setZoomTo(undefined);
  };
  useEffect(() => {
    if (!zoomTo) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setZoomTo(undefined);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomTo]);
  const pickStop = (placeId: string | null) => {
    setZoomTo((z) => nextZoom(z, placeId));
    // no celular o mapa fica no topo: abre o painel e leva a pessoa até ele
    if (placeId && window.innerWidth < 1024) {
      setMobileMapOpen(true);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      requestAnimationFrame(() => {
        document.getElementById("trip-map-mobile")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
      });
    }
  };
  const resetZoom = zoomTo && tab === "roteiro" && (
    <button
      type="button"
      onClick={() => setZoomTo(undefined)}
      className="btn-press option-in pointer-events-auto absolute left-4 top-4 z-10 min-h-11 rounded-full border border-line-strong bg-surface px-4 text-sm shadow-sm hover:bg-soft"
    >
      {tx.wholeDay}
    </button>
  );

  const shareUrl = trip.shareToken
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/trip/${trip.id}?share=${encodeURIComponent(trip.shareToken)}`
    : null;

  const share = async () => {
    const target = shareUrl ?? window.location.href;
    try {
      await navigator.clipboard.writeText(target);
      showToast(shareUrl ? tx.readOnlyCopied : tx.linkCopied);
    } catch {
      showToast(tx.copyAddress(target));
    }
  };

  const toggleShare = async (enabled: boolean) => {
    if (readOnly || shareBusy) return;
    setShareBusy(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const body = (await res.json()) as { shareToken?: string | null; error?: string };
      if (!res.ok) throw new Error(body.error ?? tx.shareFailed);
      setTrip((prev) => ({ ...prev, shareToken: body.shareToken ?? null }));
      showToast(body.shareToken ? tx.shareOn : tx.shareOff);
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.shareFailed, { ms: 4000 });
    } finally {
      setShareBusy(false);
    }
  };

  const { heroCover, placedStops, basesCount, climateStat } = useMemo(() => {
    const cover = trip.coverImage ?? trip.places.find((p) => p.image)?.image;
    const stops = trip.days.reduce((n, d) => n + d.items.filter((it) => it.placeId && it.role !== "meal").length, 0);
    const bases = trip.frame?.bases.length ?? 1;
    const climate = trip.climate?.ok ? ` · ~${Math.round(trip.climate.avgHighC)}°/${Math.round(trip.climate.avgLowC)}°` : "";
    return { heroCover: cover, placedStops: stops, basesCount: bases, climateStat: climate };
  }, [trip]);

  const tripTitle = trip.title?.trim() || dest?.name || tx.yourTrip;

  const duplicateTrip = async () => {
    if (managingTrip) return;
    setManagingTrip(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "duplicate" }),
      });
      const body = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !body.id) throw new Error(body.error ?? tx.duplicateFailed);
      router.push(`/trip/${body.id}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.duplicateFailed, { ms: 4000 });
      setManagingTrip(false);
    }
  };

  const deleteTrip = async () => {
    if (managingTrip) return;
    setManagingTrip(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(tx.deleteFailed);
      router.push("/");
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.deleteFailed, { ms: 4000 });
      setManagingTrip(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <div className="pointer-events-auto print:hidden">
        <SiteHeader compact>
          {readOnly ? (
            <>
              <span className="rounded-full bg-soft px-3 py-1 text-xs font-medium text-ink-2">{tx.readOnly}</span>
              <Link href="/" className="btn-press hidden min-h-10 items-center rounded-full border border-line-strong px-4 hover:bg-soft sm:inline-flex">
                {tx.home}
              </Link>
              <button type="button" onClick={share} className="btn-press min-h-10 rounded-full border border-line-strong px-4 hover:bg-soft">
                {tx.share}
              </button>
              <button type="button" onClick={() => window.print()} className="btn-press hidden min-h-10 items-center rounded-full border border-line-strong px-4 hover:bg-soft md:inline-flex">
                {tx.pdf}
              </button>
            </>
          ) : (
            <>
              {showChat && (
                <button
                  type="button"
                  aria-expanded={chatOpen}
                  onClick={toggleChat}
                  className={`btn-press hidden min-h-11 items-center rounded-full border px-4 md:inline-flex ${chatOpen ? "border-ink bg-soft" : "border-line-strong hover:bg-soft"}`}
                >
                  {tx.chat}
                  {agentWorking && !chatOpen && (
                    <span className="ml-2 inline-flex items-center gap-1.5 text-xs text-muted" role="status">
                      <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                      {t.tripChat.working}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={managingTrip}
                onClick={() => void duplicateTrip()}
                className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft disabled:opacity-50 md:inline-flex md:items-center"
              >
                {tx.duplicate}
              </button>
              <button
                type="button"
                aria-expanded={shareOpen}
                onClick={() => setShareOpen((v) => !v)}
                className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft md:inline-flex md:items-center"
              >
                {trip.shareToken ? tx.shared : tx.share}
              </button>
              <button type="button" onClick={() => window.print()} className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft md:inline-flex md:items-center">
                {tx.pdf}
              </button>
              {confirmDeleteTrip ? (
                <div className="hidden items-center gap-1.5 md:flex">
                  <button
                    type="button"
                    disabled={managingTrip}
                    onClick={() => void deleteTrip()}
                    className="btn-press min-h-11 rounded-full bg-warn px-4 text-sm font-semibold text-bg disabled:opacity-50"
                  >
                    {tx.confirmDelete}
                  </button>
                  <button
                    type="button"
                    disabled={managingTrip}
                    onClick={() => setConfirmDeleteTrip(false)}
                    className="btn-press min-h-11 rounded-full border border-line-strong px-3.5 text-sm hover:bg-soft"
                  >
                    {tx.cancel}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={managingTrip}
                  onClick={() => setConfirmDeleteTrip(true)}
                  className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 text-warn hover:border-warn hover:bg-soft disabled:opacity-50 md:inline-flex md:items-center"
                >
                  {tx.deleteTrip}
                </button>
              )}
              <button
                type="button"
                aria-expanded={mobileMenuOpen}
                aria-controls="trip-mobile-actions"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="btn-press min-h-11 rounded-full border border-line-strong px-3.5 text-sm hover:bg-soft md:hidden"
              >
                {mobileMenuOpen ? tx.close : tx.options}
              </button>
            </>
          )}
        </SiteHeader>
        {!readOnly && mobileMenuOpen && (
          <div id="trip-mobile-actions" className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3 text-sm md:hidden">
            {showChat && (
              <button
                type="button"
                aria-expanded={chatOpen}
                onClick={toggleChat}
                className="btn-press inline-flex min-h-10 items-center rounded-full border border-line-strong px-3.5 hover:bg-soft"
              >
                {tx.chat}
                {agentWorking && !chatOpen && (
                    <span className="ml-2 inline-flex items-center gap-1.5 text-xs text-muted" role="status">
                      <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                      {t.tripChat.working}
                    </span>
                  )}
              </button>
            )}
            <button
              type="button"
              disabled={managingTrip}
              onClick={() => void duplicateTrip()}
              className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:bg-soft disabled:opacity-50"
            >
              {tx.duplicate}
            </button>
            <button
              type="button"
              aria-expanded={shareOpen}
              onClick={() => {
                setShareOpen((v) => !v);
                setMobileMenuOpen(false);
              }}
              className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:bg-soft"
            >
              {trip.shareToken ? tx.shared : tx.share}
            </button>
            <button type="button" onClick={() => window.print()} className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:bg-soft">
              {tx.pdf}
            </button>
            {confirmDeleteTrip ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={managingTrip}
                  onClick={() => void deleteTrip()}
                  className="btn-press min-h-10 rounded-full bg-warn px-3.5 font-semibold text-bg disabled:opacity-50"
                >
                  {tx.confirmDelete}
                </button>
                <button
                  type="button"
                  disabled={managingTrip}
                  onClick={() => setConfirmDeleteTrip(false)}
                  className="btn-press min-h-10 rounded-full border border-line-strong px-3 hover:bg-soft"
                >
                  {tx.cancel}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={managingTrip}
                onClick={() => setConfirmDeleteTrip(true)}
                className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 text-warn hover:border-warn hover:bg-soft disabled:opacity-50"
              >
                {tx.deleteTrip}
              </button>
            )}
          </div>
        )}
        {!readOnly && shareOpen && (
          <div className="flex flex-col gap-3 border-b border-line bg-surface px-4 py-3.5 text-sm sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  {trip.shareToken ? tx.shareActive : tx.private}
                </p>
                <p className="text-xs text-ink-2">
                  {trip.shareToken
                    ? tx.shareActiveHelp
                    : tx.privateHelp}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={() => void toggleShare(!trip.shareToken)}
                  className={`btn-press min-h-9 rounded-full px-4 text-xs font-semibold disabled:opacity-50 ${
                    trip.shareToken
                      ? "border border-line-strong text-warn hover:border-warn hover:bg-soft"
                      : "bg-accent text-bg"
                  }`}
                >
                  {trip.shareToken ? tx.disableLink : tx.enableLink}
                </button>
                <button
                  type="button"
                  onClick={() => setShareOpen(false)}
                  className="min-h-9 rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink"
                >
                  {tx.close}
                </button>
              </div>
            </div>
            {shareUrl && (
              <div className="flex flex-col gap-2 rounded-xl border border-line-strong bg-bg px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 break-all font-mono text-xs text-ink">{shareUrl}</p>
                <button
                  type="button"
                  onClick={() => void share()}
                  className="btn-press min-h-9 shrink-0 rounded-full bg-ink px-4 text-xs font-semibold text-bg"
                >
                  {tx.copyLink}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="pointer-events-auto flex flex-none flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-line bg-bg px-4 pt-4 sm:px-6 sm:pt-5 lg:px-8">
        <div className="flex items-center gap-3.5 pb-3 sm:gap-4 sm:pb-4">
          {heroCover && (
            <div className="h-14 w-20 shrink-0 overflow-hidden rounded-2xl border border-line bg-soft sm:h-20 sm:w-32">
              <PlacePhoto src={heroCover} alt="" className="h-full w-full object-cover" />
            </div>
          )}
          <div className="min-w-0">
            {renamingTrip ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const clean = tripTitleDraft.trim();
                  if (!clean || patching) return;
                  const ok = await patchTrip({ kind: "renameTrip", title: clean }, tx.renamed, false);
                  if (ok) setRenamingTrip(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenamingTrip(false);
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <label htmlFor="trip-rename-input" className="sr-only">
                  {tx.tripName}
                </label>
                <input
                  id="trip-rename-input"
                  value={tripTitleDraft}
                  onChange={(e) => setTripTitleDraft(e.target.value)}
                  maxLength={80}
                  required
                  autoFocus
                  className="min-w-0 rounded-xl border border-line-strong bg-surface px-3 py-1.5 font-serif text-base text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 sm:text-[28px]"
                />
                <button type="submit" disabled={patching || !tripTitleDraft.trim()} className="btn-press min-h-9 rounded-full bg-ink px-4 text-xs font-semibold text-bg disabled:opacity-50">
                  {tx.save}
                </button>
                <button type="button" onClick={() => setRenamingTrip(false)} className="btn-press min-h-9 rounded-full border border-line-strong px-3 text-xs hover:bg-soft">
                  {tx.cancel}
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h1 className="font-serif text-[clamp(28px,7vw,52px)] leading-[0.95] tracking-tight">{tripTitle}</h1>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setTripTitleDraft(tripTitle);
                      setRenamingTrip(true);
                    }}
                    className="min-h-8 rounded-full px-2.5 py-0.5 text-xs text-muted hover:bg-soft hover:text-ink print:hidden"
                  >
                    {tx.rename}
                  </button>
                )}
              </div>
            )}
            <p className="mt-1.5 text-sm text-ink-2 sm:text-base">{tripSubtitle(trip, locale)}</p>
            <p className="mt-1 text-xs tabular-nums text-muted">
              {tx.days(trip.days.length)} · {tx.bases(basesCount)} · {tx.mapStops(placedStops)}
              {climateStat}
            </p>
          </div>
        </div>
        <div className="flex w-full items-center justify-between gap-4 sm:w-auto print:hidden">
          <div role="tablist" aria-label={tx.sections} className="flex gap-6">
            {(
              [
                ["roteiro", tx.itinerary],
                ["visao", tx.overview],
              ] as const
            ).map(([id, label], idx, list) => (
              <button
                key={id}
                id={`tab-${id}`}
                role="tab"
                type="button"
                tabIndex={tab === id ? 0 : -1}
                aria-selected={tab === id}
                aria-controls={`panel-${id}`}
                onClick={() => pickTab(id)}
                onKeyDown={(e) => {
                  let nextIdx = -1;
                  if (e.key === "ArrowRight") nextIdx = (idx + 1) % list.length;
                  else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + list.length) % list.length;
                  else if (e.key === "Home") nextIdx = 0;
                  else if (e.key === "End") nextIdx = list.length - 1;
                  if (nextIdx >= 0) {
                    e.preventDefault();
                    const nextId = list[nextIdx][0];
                    pickTab(nextId);
                    document.getElementById(`tab-${nextId}`)?.focus();
                  }
                }}
                className={`tab relative min-h-11 pb-3.5 text-[15px] sm:pb-4 ${tab === id ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === "roteiro" && (
            <button
              type="button"
              onClick={() => setMobileMapOpen((v) => !v)}
              className="btn-press mb-2 min-h-9 rounded-full border border-line-strong px-3 text-xs font-medium text-ink-2 hover:bg-soft lg:hidden"
            >
              {mobileMapOpen ? tx.hideMap : tx.showMap}
            </button>
          )}
        </div>
      </div>

      {tab === "roteiro" && mobileMapOpen && (
        <div className="relative h-[28vh] min-h-[200px] flex-none border-b border-line lg:hidden print:hidden">
          <div id="trip-map-mobile" aria-hidden="true" className="absolute inset-0" />
          {resetZoom}
        </div>
      )}

      <div id="main-content" className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {tab === "roteiro" ? (
          <div id="panel-roteiro" role="tabpanel" aria-labelledby="tab-roteiro" className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <nav aria-label={tx.daysNav} className="pointer-events-auto flex flex-none gap-1.5 overflow-x-auto border-b border-line bg-bg px-4 py-3 lg:w-[264px] lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-0 lg:py-5 print:hidden">
              {trip.frame && (
                <button
                  type="button"
                  aria-current={showLogistics ? "true" : undefined}
                  onClick={() => pickDay(LOGISTICS)}
                  className={`btn-press day-tab flex min-h-11 flex-none items-center gap-3 rounded-xl px-3.5 py-2 text-left lg:mx-3 ${showLogistics ? "bg-soft" : "hover:bg-soft/60"}`}
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-soft text-ink-2">
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <path d="M3 7h18M6 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2M5 7v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-xs text-muted">{tx.beforeAll}</span>
                    <span className={`block text-[15px] ${showLogistics ? "font-semibold" : ""}`}>{tx.logistics}</span>
                  </div>
                </button>
              )}
              {trip.days.map((d) => {
                const dayThumb = d.items.map((it) => (it.placeId ? byId.get(it.placeId) : undefined)).find((p) => p?.image);
                const stopCount = d.items.filter((it) => it.placeId && it.role !== "meal").length;
                const microLabel =
                  d.type === "travel"
                    ? tx.travelDay
                    : stopCount === 0
                      ? tx.noStops
                      : tx.stops(stopCount);
                const isCurrent = !showLogistics && d.n === day.n;
                const reviewN = reviewByDay.get(d.n) ?? 0;
                return (
                  <button
                    key={d.n}
                    type="button"
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => pickDay(d.n)}
                    className={`btn-press day-tab flex min-h-11 max-w-[230px] flex-none items-center gap-3 rounded-xl px-3.5 py-2 text-left lg:mx-3 lg:max-w-none ${
                      isCurrent ? "bg-soft" : "hover:bg-soft/60"
                    }`}
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-soft text-xs font-medium tabular-nums text-muted">
                      {dayThumb?.image ? (
                        <PlacePhoto src={dayThumb.image} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span>{d.n}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="flex items-center gap-1.5 text-muted">
                          {tx.dayN(d.n)}
                          {/* pontos abertos da revisão neste dia (o cartão abre pelo selo no cabeçalho do dia) */}
                          {reviewN > 0 && (
                            <span title={t.review.dayCount(reviewN)} className="inline-flex items-center gap-1 rounded-full bg-soft px-1.5 font-semibold text-ink print:hidden">
                              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
                              <span aria-hidden="true">{reviewN}</span>
                              <span className="sr-only">{t.review.dayCount(reviewN)}</span>
                            </span>
                          )}
                        </span>
                        <span className={d.type !== "travel" && stopCount === 0 ? "font-medium text-accent" : "text-muted"}>{microLabel}</span>
                      </div>
                      <span className={`mt-0.5 block line-clamp-1 text-[14px] ${isCurrent ? "font-semibold text-ink" : "text-ink-2"}`}>
                        {d.title}
                      </span>
                    </div>
                  </button>
                );
              })}
            </nav>

            <section key={showLogistics ? "logistica" : day.n} className="day-in pointer-events-auto min-w-0 flex-1 overflow-y-auto bg-bg px-4 py-6 sm:px-6 lg:px-10 lg:py-7 print:hidden">
              {showLogistics ? (
                <Logistics
                  trip={trip}
                  readOnly={readOnly}
                  busy={patching}
                  // o desfazer do servidor volta a versão inteira, regras e esqueleto inclusive
                  onEdit={readOnly ? undefined : (op, doneMsg, opts) => patchTrip(op, doneMsg, true, opts?.long)}
                  review={showChat ? <ReviewFindings trip={trip} review={review} busy={patching} onUndo={() => void handleUndo()} /> : undefined}
                  reviewCounts={showChat ? reviewByBase : undefined}
                  onOpenReview={(baseId) => openReviewAt(firstFindingAt(reviewOpen, { baseId }))}
                />
              ) : (
                <DayTimeline
                  trip={trip}
                  day={day}
                  byId={byId}
                  activeId={activeId}
                  zoomTo={zoomTo}
                  busy={patching}
                  addingStop={addingStop}
                  onHover={(id) => scheduleHover(id, id ? null : undefined)}
                  onHoverPool={(pl) => scheduleHover(pl?.id, pl ?? null)}
                  onPick={pickStop}
                  findingCount={trip.frame ? findingsByDay.get(day.n) : undefined}
                  onOpenFindings={() => pickDay(LOGISTICS)}
                  reviewCount={showChat ? reviewByDay.get(day.n) : undefined}
                  onOpenReview={() => openReviewAt(firstFindingAt(reviewOpen, { day: day.n }))}
                  {...(!readOnly && {
                    onToggleAddStop: () => setAddingStop((v) => !v),
                    // o ajuste do dia agora é pedido na conversa: abre a gaveta com o começo do pedido pronto
                    ...(chat && {
                      onOpenRefine: (initialInstruction?: string) => openChatWith(`${t.tripChat.redoDay(day.n)}${initialInstruction ?? ""}`),
                    }),
                    onSwap: (index) => setSwapAt({ day: day.n, index }),
                    onMove: (index, toIndex) => void patchTrip({ kind: "moveItem", day: day.n, index, toIndex }, tx.reordered),
                    onEdit: (index, patch) => void patchTrip({ kind: "updateItem", day: day.n, index, patch }, tx.itemSaved),
                    onMoveDay: (index, toDay, slot) => void patchTrip({ kind: "moveToDay", fromDay: day.n, index, toDay, slot }, tx.movedTo(toDay)),
                    onRemove: (index) => void patchTrip({ kind: "removeItem", day: day.n, index }, tx.itemRemoved),
                    onAddStop: async (stop) => {
                      clearTimeout(hoverTimerRef.current);
                      setHoveredPoolPlace(null);
                      setActiveId(undefined);
                      const ok = await patchTrip({ kind: "addItem", day: day.n, ...stop }, tx.stopAdded);
                      if (ok) setAddingStop(false);
                    },
                    onSwapDay: (toDay) => void patchTrip({ kind: "swapDays", dayA: day.n, dayB: toDay }, tx.daysSwapped(day.n, toDay)),
                  })}
                />
              )}
            </section>
          </div>
        ) : (
          <section id="panel-visao" role="tabpanel" aria-labelledby="tab-visao" className="day-in pointer-events-auto min-w-0 flex-1 overflow-y-auto bg-bg px-4 py-6 sm:px-6 sm:py-8 lg:px-12 print:hidden">
            <Overview trip={trip} />
          </section>
        )}

        <div className="relative hidden flex-none lg:block lg:w-[38%] lg:max-w-[560px] print:hidden">
          <div id="trip-map" aria-hidden="true" className="absolute inset-0" />
          {resetZoom}
        </div>
      </div>

      {/* versão para imprimir / PDF: todos os dias e a visão geral, sem mapa */}
      <div className="hidden print:block">
        {trip.frame && (
          <section className="break-inside-avoid-page px-2 py-4">
            <Logistics trip={trip} readOnly />
          </section>
        )}
        {trip.days.map((d) => (
          <section key={d.n} className="break-inside-avoid-page px-2 py-4">
            <DayTimeline trip={trip} day={d} byId={byId} printMode />
          </section>
        ))}
        <Overview trip={trip} />
      </div>

      {!readOnly && swapAt && (
        <SwapPanel
          trip={trip}
          at={swapAt}
          onClose={() => setSwapAt(null)}
          busy={patching}
          onApply={async (swap) => {
            const target = swapAt;
            const ok = await patchTrip({ kind: "swapStop", day: target.day, index: target.index, ...swap }, tx.swapped);
            // trocou, ou a viagem mudou em outra aba (a posição pode não valer mais): fecha; outra falha deixa o painel aberto
            if (ok || conflictedRef.current) setSwapAt(null);
          }}
          onMakeFree={async () => {
            const target = swapAt;
            setSwapAt(null);
            await patchTrip(
              {
                kind: "updateItem",
                day: target.day,
                index: target.index,
                patch: { title: contentT.freeTitle, note: contentT.freeNote, tip: null, durationMin: null, placeId: null },
              },
              tx.madeFree,
            );
          }}
          onRemove={async () => {
            const target = swapAt;
            setSwapAt(null);
            await patchTrip({ kind: "removeItem", day: target.day, index: target.index }, tx.itemRemoved);
          }}
        />
      )}

      {showChat && chatMounted && (
        <TripChat
          tripId={trip.id}
          trip={trip}
          review={review}
          onUndo={() => void handleUndo()}
          focus={chatFocus}
          open={chatOpen}
          onClose={() => setChatOpen(false)}
          pageBusy={patching}
          writeLock={writeLock}
          onTurn={onChatTurn}
          onWorking={setAgentWorking}
          prefill={chatPrefill}
          historyKey={chatHistoryKey}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="toast pointer-events-auto fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-full bg-ink px-5 py-3 text-sm text-bg shadow-lg print:hidden"
        >
          <span className="truncate">{toast.msg}</span>
          {toast.canUndo && (
            <button type="button" disabled={patching} onClick={() => void handleUndo()} className="flex-none font-semibold underline underline-offset-4 disabled:opacity-50">
              {tx.undo}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
