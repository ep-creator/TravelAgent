"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sourceMark } from "@/lib/frame/client";
import { focusOf } from "@/lib/map/focus";
import type { MapPoint } from "@/lib/map/points";
import { useMapMode } from "@/lib/map/view";
import { monthName } from "@/lib/chat/notes";
import type { TurnEffect } from "@/lib/chat/turn";
import { placeParts } from "@/lib/profile-rows";
import type { Place } from "@/lib/tools/places";
import { currencyOf, estimateBudget, formatRange, peopleOf } from "@/lib/trip/budget";
import { checkTrip } from "@/lib/trip/checks";
import { countByBase, countByDay, firstFindingAt } from "@/lib/review/chat";
import { badgeLabel, dayHeader, dayMapPoints, dayMobilitySummary } from "@/lib/trip/dayview";
import type { TripOp } from "@/lib/trip/engine/ops";
import { analyzeDay } from "@/lib/trip/insights";
import { eventsSearchUrl, flightsSearchUrl, staysSearchUrl } from "@/lib/trip/links";
import { isMealKind } from "@/lib/trip/meals";
import { readNdjson } from "@/lib/trip/ndjson";
import { tripStage, tripVersion, type Day, type Item, type Slot, type Trip } from "@/lib/trip/schema";
import { kindLabel, tripSubtitle } from "@/lib/trip/view";
import { localeOrDefault } from "@/lib/i18n/locale";
import { getDict } from "@/lib/i18n/dict";
import { nextZoom } from "@/lib/trip/zoom";
import { PlacePhoto } from "../PlacePhoto";
import { useLocale, useT } from "@/lib/i18n/client";
import { numberFmt } from "@/lib/i18n/format";
import { SiteHeader } from "../SiteHeader";
import { ItemRow } from "./ItemRow";
import { Logistics } from "./Logistics";
import { ReviewFindings, useTripReview } from "./logistics/ReviewFindings";

const AddStopForm = dynamic(() => import("./AddStopForm").then((m) => m.AddStopForm), { ssr: false });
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

function DayTimeline({
  trip,
  day,
  byId,
  activeId,
  zoomTo,
  busy = false,
  addingStop = false,
  onToggleAddStop,
  onOpenRefine,
  onHover,
  onHoverPool,
  onPick,
  onSwap,
  onMove,
  onEdit,
  onMoveDay,
  onRemove,
  onAddStop,
  onSwapDay,
  findingCount,
  onOpenFindings,
  reviewCount,
  onOpenReview,
  printMode = false,
}: {
  trip: Trip;
  day: Day;
  byId: Map<string, Place>;
  activeId?: string;
  zoomTo?: string;
  busy?: boolean;
  addingStop?: boolean;
  onToggleAddStop?: () => void;
  onOpenRefine?: (initialInstruction?: string) => void;
  onHover?: (id?: string) => void;
  onHoverPool?: (place?: Place) => void;
  onPick?: (placeId: string | null) => void;
  onSwap?: (index: number) => void;
  onMove?: (index: number, toIndex: number) => void;
  onEdit?: (index: number, patch: { title: string; note: string; tip: string | null; slot: Slot; time?: string | null; durationMin: number | null }) => void;
  onMoveDay?: (index: number, toDay: number, slot: Slot) => void;
  onRemove?: (index: number) => void;
  onAddStop?: (stop: { slot: Slot; title: string; note: string; tip?: string; role?: Exclude<Item["role"], "lodging">; place?: Place }) => void;
  onSwapDay?: (toDay: number) => void;
  /** Quantos achados da checagem caem neste dia; o selo abre a Logística. */
  findingCount?: number;
  onOpenFindings?: () => void;
  /** Pontos abertos da revisão neste dia: o selo abre o cartão na conversa. */
  reviewCount?: number;
  onOpenReview?: () => void;
  printMode?: boolean;
}) {
  const locale = useLocale();
  const t = useT();
  const tx = t.trip;
  const currency = trip.frame?.currency || currencyOf(trip.profile, localeOrDefault(trip.lang));
  const head = dayHeader(trip, day);
  const insights = printMode ? [] : analyzeDay(trip, day, locale);
  const contentLocale = localeOrDefault(trip.lang);
  const contentT = getDict(contentLocale).trip;
  const sameBaseDays = trip.days.filter((d) => d.n !== day.n && (day.base === undefined || d.base === undefined || d.base === day.base));
  const dayChoices = trip.days.map((d) => ({ n: d.n, title: d.title }));
  const sources = new Set(trip.places.map((p) => p.source).filter(Boolean));
  const placeAttribution =
    sources.has("google") && sources.has("osm")
      ? tx.placesGoogleOsm
      : sources.has("google")
        ? tx.placesGoogle
        : tx.placesOsm;
  const placedCount = day.items.filter((it) => it.placeId && it.role !== "meal").length;
  const usedAnywhere = useMemo(
    () => new Set(trip.days.flatMap((d) => d.items.map((it) => it.placeId)).filter((id): id is string => !!id)),
    [trip.days],
  );
  const baseAttractionsPool = useMemo(
    () =>
      trip.places
        .filter((p) => !usedAnywhere.has(p.id) && !isMealKind(p.kind) && (!day.base || !p.baseId || p.baseId === day.base))
        .sort(
          (a, b) =>
            (b.rating ?? 0) * Math.log10((b.reviews ?? 0) + 1) -
            (a.rating ?? 0) * Math.log10((a.reviews ?? 0) + 1),
        ),
    [trip.places, usedAnywhere, day.base],
  );
  const [poolOpen, setPoolOpen] = useState(day.type !== "travel" && placedCount === 0);
  const [showAllPool, setShowAllPool] = useState(false);
  const basePoolName = head.base ?? trip.profile.destination?.name ?? tx.thisDestination;
  const visiblePool = showAllPool ? baseAttractionsPool : baseAttractionsPool.slice(0, 8);
  let n = 0;
  return (
    <div className="max-w-[720px]">
      <h2 className="font-serif text-[26px] leading-tight sm:text-[34px]">
        <span className="tabular-nums text-muted">{tx.dayN(day.n)}</span> {day.title}
      </h2>
      {(head.badge || head.base || (!printMode && !!findingCount && onOpenFindings) || (!printMode && !!reviewCount && onOpenReview)) && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[15px] text-ink-2">
          {head.badge && (
            <span className="rounded-full border border-line-strong px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink">{day.type ? (badgeLabel(day.type, locale) ?? head.badge) : head.badge}</span>
          )}
          {head.base && (
            <span>
              {tx.baseIn(head.base)}
              {head.stay && <span className="text-muted"> · {head.stay}</span>}
            </span>
          )}
          {!printMode && !!findingCount && onOpenFindings && (
            <button
              type="button"
              onClick={onOpenFindings}
              className="btn-press inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-strong px-2.5 text-xs text-ink-2 hover:border-ink hover:bg-soft hover:text-ink"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warn" />
              {t.checks.count(findingCount)}
            </button>
          )}
          {!printMode && !!reviewCount && onOpenReview && (
            <button
              type="button"
              onClick={onOpenReview}
              aria-label={t.review.dayCount(reviewCount)}
              title={t.review.dayCount(reviewCount)}
              className="btn-press inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-strong px-2.5 text-xs font-semibold text-ink hover:border-ink hover:bg-soft print:hidden"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
              <span aria-hidden="true">{reviewCount}</span>
            </button>
          )}
        </p>
      )}
      {day.summary && <p className="mt-2 max-w-[60ch] text-pretty text-ink-2">{day.summary}</p>}
      <p className="mt-2 text-sm tabular-nums text-muted">
        {dayMobilitySummary(day, locale)}
        {trip.climate ? tx.typicalHigh(Math.round(trip.climate.avgHighC)) : "."}
      </p>

      {!printMode && (onOpenRefine || onToggleAddStop) && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {onOpenRefine && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onOpenRefine()}
              className="btn-press btn-lift min-h-10 rounded-full bg-accent px-4 text-sm font-semibold text-bg disabled:opacity-50"
            >
              {tx.refineDay}
            </button>
          )}
          {onToggleAddStop && (
            <button
              type="button"
              disabled={busy}
              onClick={onToggleAddStop}
              className="btn-press min-h-10 rounded-full border border-line-strong px-4 text-sm hover:border-ink hover:bg-soft disabled:opacity-50"
            >
              {addingStop ? tx.closeForm : tx.addStop}
            </button>
          )}
          {onSwapDay && sameBaseDays.length > 0 && (
            <select
              aria-label={tx.swapDayLabel}
              value=""
              disabled={busy}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v) onSwapDay(v);
              }}
              className="min-h-10 rounded-full border border-line-strong bg-surface px-3.5 text-sm text-ink-2 disabled:opacity-50"
            >
              <option value="" className="bg-surface text-ink">
                {tx.swapDayWith}
              </option>
              {sameBaseDays.map((d) => (
                <option key={d.n} value={d.n} className="bg-surface text-ink">
                  {`${tx.dayN(d.n)} (${d.title})`}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {!printMode && insights.length > 0 && (
        <div role="region" aria-label={tx.daySuggestions} className="mt-4 flex flex-col gap-2">
          {insights.map((ins) => (
            <div
              key={ins.id}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${
                ins.tone === "warn" ? "border-warn/35 bg-surface/80" : "border-line-strong bg-surface/60"
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{ins.title}</p>
                <p className="text-ink-2">{ins.detail}</p>
              </div>
              {onOpenRefine && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onOpenRefine(ins.refinePrompt)}
                  className="btn-press min-h-9 flex-none rounded-full border border-line-strong px-3.5 text-xs font-semibold hover:border-ink hover:bg-soft disabled:opacity-50"
                >
                  {ins.actionLabel}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {!printMode && addingStop && onAddStop && (
        <AddStopForm tripId={trip.id} dayN={day.n} busy={busy} onAdd={onAddStop} onCancel={() => onToggleAddStop?.()} contentLocale={contentLocale} />
      )}

      {!printMode && onAddStop && baseAttractionsPool.length > 0 && (
        <section className="mt-4 rounded-2xl border border-line-strong bg-surface/70 p-4">
          <button
            type="button"
            aria-expanded={poolOpen}
            onClick={() => setPoolOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-3 text-left"
          >
            <div>
              <p className="font-semibold text-[15px] text-ink">
                {tx.moreIn(basePoolName)}{" "}
                <span className="font-normal tabular-nums text-muted">({baseAttractionsPool.length})</span>
              </p>
              <p className="text-xs text-ink-2">{tx.poolHelp}</p>
            </div>
            <span className="rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-2">
              {poolOpen ? tx.collapse : tx.explore}
            </span>
          </button>

          {poolOpen && (
            <div className="mt-3.5 flex flex-col gap-2">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {visiblePool.map((p) => (
                  <article
                    key={p.id}
                    onMouseEnter={() => onHoverPool?.(p)}
                    onMouseLeave={() => onHoverPool?.(undefined)}
                    onFocus={() => onHoverPool?.(p)}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget)) onHoverPool?.(undefined);
                    }}
                    className="cv-auto flex items-start justify-between gap-2.5 rounded-xl border border-line bg-bg p-2.5 transition-colors hover:border-ink"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onHoverPool?.(p);
                        onPick?.(p.id);
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                    >
                      <PlacePhoto src={p.image} alt={p.name} className="h-12 w-12 flex-none rounded-lg bg-soft object-cover" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[14px] text-ink">{p.name}</p>
                        <p className="text-[11px] tabular-nums text-muted">
                          {kindLabel(p.kind, locale)}
                          {p.rating !== undefined ? ` · ${numberFmt(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(p.rating)}★` : ""}
                          {p.reviews ? ` (${numberFmt(locale).format(p.reviews)})` : ""}
                        </p>
                        {(p.openingHours || p.description) && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-ink-2">{p.openingHours ?? p.description}</p>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onAddStop({
                          slot: "afternoon",
                          role: "anchor",
                          title: p.name,
                          note: p.description ?? contentT.poolNote(kindLabel(p.kind, contentLocale), basePoolName),
                          ...(p.openingHours ? { tip: contentT.hoursTip(p.openingHours) } : {}),
                          place: p,
                        })
                      }
                      className="btn-press min-h-10 flex-none rounded-full bg-ink px-3.5 text-xs font-semibold text-bg hover:opacity-90 disabled:opacity-50"
                    >
                      {tx.add}
                    </button>
                  </article>
                ))}
              </div>
              {baseAttractionsPool.length > 8 && (
                <button
                  type="button"
                  onClick={() => setShowAllPool((v) => !v)}
                  className="self-start text-xs font-medium text-ink-2 underline underline-offset-4 hover:text-ink"
                >
                  {showAllPool ? tx.showLess : tx.showAllAttractions(baseAttractionsPool.length)}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {!printMode &&
        (() => {
          const seen = new Set<string>();
          const photos: { placeId: string; title: string; image: string }[] = [];
          for (const it of day.items) {
            if (!it.placeId || seen.has(it.placeId)) continue;
            const p = byId.get(it.placeId);
            if (!p?.image) continue;
            seen.add(it.placeId);
            photos.push({ placeId: p.id, title: it.title, image: p.image });
            if (photos.length >= 4) break;
          }
          if (!photos.length) return null;
          return (
            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {photos.map((ph) => (
                <button
                  key={ph.placeId}
                  type="button"
                  onClick={() => onPick?.(ph.placeId)}
                  className="btn-press group relative aspect-[4/3] overflow-hidden rounded-xl border border-line bg-surface text-left"
                >
                  <PlacePhoto src={ph.image} alt={ph.title} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-ink/80 via-ink/35 to-transparent px-2.5 pb-2 pt-5 text-[11px] font-medium text-bg">
                    {ph.title}
                  </span>
                </button>
              ))}
            </div>
          );
        })()}

      <ol className="@container mt-6 border-t border-line">
        {day.items.map((it, i) => {
          const place = it.placeId ? byId.get(it.placeId) : undefined;
          return (
            <ItemRow
              key={`${it.slot}-${i}-${it.placeId ?? it.title}`}
              day={day}
              index={i}
              totalItems={day.items.length}
              place={place}
              num={place ? ++n : null}
              currency={currency}
              activeId={activeId}
              zoomTo={zoomTo}
              days={dayChoices}
              busy={busy}
              onHover={onHover}
              onPick={onPick}
              onSwap={onSwap}
              onMove={onMove ? (to) => onMove(i, to) : undefined}
              onEdit={onEdit ? (patch) => onEdit(i, patch) : undefined}
              onMoveDay={onMoveDay ? (toDay, slot) => onMoveDay(i, toDay, slot) : undefined}
              onRemove={onRemove ? () => onRemove(i) : undefined}
              printMode={printMode}
            />
          );
        })}
      </ol>
      {!printMode && <p className="mt-4 text-xs text-muted">{placeAttribution}. {tx.checkHours}</p>}
    </div>
  );
}

function Overview({ trip }: { trip: Trip }) {
  const locale = useLocale();
  const tx = useT().trip;
  const p = trip.profile;
  const dest = p.destination;
  const city = dest ? placeParts(dest).slice(0, 2).join(", ") : "";
  // mesma contagem do orçamento (tamanho informado ou padrão do tipo)
  const adults = p.party ? peopleOf(p).people : undefined;
  const month = trip.climate ? monthName(trip.climate.month, locale) : p.when?.month;
  const budget = estimateBudget(trip);
  const essentials = trip.overview.essentials;

  const gallery: { src: string; alt: string }[] = [];
  const seenImg = new Set<string>();
  const pushImg = (src: string | undefined, alt: string) => {
    if (!src || seenImg.has(src) || gallery.length >= 4) return;
    seenImg.add(src);
    gallery.push({ src, alt });
  };
  pushImg(trip.coverImage, dest?.name ?? tx.destination);
  for (const b of trip.frame?.bases ?? []) {
    const stay = b.chosenStay != null ? b.areas[b.chosenArea]?.stays[b.chosenStay] : undefined;
    pushImg(stay?.image, stay?.name ?? b.name);
  }
  for (const pl of trip.places) {
    if (pl.kind !== "food" && pl.kind !== "cafe") pushImg(pl.image, pl.name);
  }

  return (
    <div className="max-w-[980px]">
      {gallery.length > 0 && (
        <div className={`mb-7 grid gap-2.5 ${gallery.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-4"}`}>
          {gallery.map((g, gi) => (
            <div
              key={g.src}
              className={`relative overflow-hidden rounded-2xl border border-line bg-surface ${
                gi === 0 && gallery.length === 3 ? "col-span-2 aspect-[16/9]" : "aspect-[4/3]"
              }`}
            >
              <PlacePhoto src={g.src} alt={g.alt} className="h-full w-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-ink/80 via-ink/30 to-transparent px-3 pb-2 pt-5 text-xs font-medium text-bg">
                {g.alt}
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="max-w-[36ch] font-serif text-[clamp(24px,2.4vw,30px)] leading-snug">{trip.overview.why}</p>

      <div className="mt-10 grid gap-x-10 gap-y-10 border-t border-ink pt-8 md:grid-cols-2">
        <section>
          <h2 className="font-serif text-[26px]">{tx.whereToStay}</h2>
          <ul className="mt-3 flex flex-col gap-4">
            {trip.overview.neighborhoods.map((n) => (
              <li key={n.name}>
                <p className="font-semibold">{n.name}</p>
                <p className="text-[15px] text-ink-2">{n.why}</p>
                {dest && (
                  <a
                    href={staysSearchUrl({ city: `${n.name}, ${dest.name}`, startDate: p.when?.startDate, endDate: p.when?.endDate, adults }, locale)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-sm underline underline-offset-4 print:hidden"
                  >
                    {tx.seeStays}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="font-serif text-[26px]">{tx.gettingThere}</h2>
          <p className="mt-3 text-[15px] text-ink-2">
            {p.origin
              ? tx.flightSearch(p.origin, dest?.name ?? tx.theDestination)
              : tx.flightSearchNoOrigin}
          </p>
          {dest && (
            <a
              href={flightsSearchUrl({ origin: p.origin, destination: city, startDate: p.when?.startDate, endDate: p.when?.endDate }, locale)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-semibold text-bg print:hidden"
            >
              {tx.searchFlights}
            </a>
          )}
          <p className="mt-2 text-xs text-muted">{tx.pricesNote}</p>
        </section>

        <section>
          <h2 className="font-serif text-[26px]">{tx.weather}</h2>
          {trip.climate ? (
            <>
              <p className="mt-3 font-serif text-[44px] leading-none tabular-nums">
                {Math.round(trip.climate.avgHighC)}° <span className="text-muted">/ {Math.round(trip.climate.avgLowC)}°</span>
              </p>
              <p className="mt-2 text-[15px] tabular-nums text-ink-2">
                {tx.climateLine(month ?? "", `${trip.climate.years[0]}–${trip.climate.years.at(-1)}`, Math.round(trip.climate.rainyDayShare * 10), trip.climate.avgMonthlyRainMm)}
              </p>
              <p className="mt-1 text-xs text-muted">{locale === "en" ? trip.climate.source.replace("dados históricos", "historical data") : trip.climate.source}. {tx.historicalAverage}</p>
            </>
          ) : (
            <p className="mt-3 text-[15px] text-ink-2">{tx.noClimate}</p>
          )}
        </section>

        <section>
          <h2 className="font-serif text-[26px]">{tx.beforeYouGo}</h2>
          <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[15px] text-ink-2 marker:text-muted">
            {trip.overview.checklist.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {dest && (
            <a
              href={eventsSearchUrl({ city: dest.name, month }, locale)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-block text-sm underline underline-offset-4 print:hidden"
            >
              {tx.events(dest.name, month)}
            </a>
          )}
        </section>

        {budget && (
          <section className="md:col-span-2">
            <h2 className="font-serif text-[26px]">{tx.estimatedBudget}</h2>
            <p className="mt-1 text-[15px] text-ink-2">
              {tx.budgetFor(trip.days.length, budget.nights, budget.people, budget.peopleAssumed)}
            </p>
            <dl className="mt-4 max-w-[560px] border-t border-line">
              {budget.lines.map((l) => (
                <div key={l.key} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 text-[15px]">
                  <dt className="text-ink-2">{locale === "en" ? tx.budgetLines[l.key] : l.label}</dt>
                  <dd className="text-right tabular-nums">
                    {formatRange(l.range, budget.currency, locale)}
                    {l.source && <span className="ml-2 whitespace-nowrap text-[11px] uppercase tracking-wide text-muted">{sourceMark(l.source, undefined, locale)}</span>}
                  </dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-4 border-b border-ink py-3">
                <dt className="font-semibold">{tx.total}</dt>
                <dd className="font-serif text-[26px] leading-none tabular-nums">{formatRange(budget.total, budget.currency, locale)}</dd>
              </div>
              {budget.people > 1 && (
                <div className="flex items-baseline justify-between gap-4 py-2 text-sm text-muted">
                  <dt>{tx.perPersonEstimated}</dt>
                  <dd className="tabular-nums">
                    ~
                    {formatRange(
                      { low: Math.round(budget.total.low / budget.people), high: Math.round(budget.total.high / budget.people) },
                      budget.currency,
                      locale,
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <p className="mt-2 text-xs text-muted">
              {trip.frame ? tx.sourcesLegend : tx.estimatedValues} — {tx.checkLinks}
            </p>
          </section>
        )}

        {essentials && (
          <section className="border-t border-line pt-8 md:col-span-2">
            <h2 className="font-serif text-[26px]">{tx.guide}</h2>
            <p className="mt-1 text-[15px] text-ink-2">{tx.guideIntro}</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  [tx.essentials.documents, essentials.documents],
                  [tx.essentials.money, essentials.money],
                  [tx.essentials.connectivity, essentials.connectivity],
                  [tx.essentials.gettingAround, essentials.gettingAround],
                  [tx.essentials.packing, essentials.packing],
                  [tx.essentials.safetyAndEtiquette, essentials.safetyAndEtiquette],
                  [tx.essentials.bookings, essentials.bookings],
                ] as const
              ).map(([title, text]) => (
                <article key={title} className="rounded-2xl border border-line bg-surface p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">{title}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{text}</p>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>

      <p className="mt-12 border-t border-line pt-4 text-xs text-muted">
        {tx.credits}
      </p>
    </div>
  );
}
