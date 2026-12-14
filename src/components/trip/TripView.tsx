"use client";

import dynamic from "next/dynamic";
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
import { tripStage, type Trip } from "@/lib/trip/schema";
import { localeOrDefault } from "@/lib/i18n/locale";
import { getDict } from "@/lib/i18n/dict";
import { nextZoom } from "@/lib/trip/display/zoom";
import { useLocale, useT } from "@/lib/i18n/client";
import { DayList, LOGISTICS } from "./DayList";
import { DayTimeline } from "./DayTimeline";
import { TripHeader } from "./header/TripHeader";
import type { Tab } from "./header/TripTabs";
import { Logistics } from "./Logistics";
import { ReviewFindings, useTripReview } from "./logistics/ReviewFindings";
import { moveOps, type ItemPatch } from "./item-edit";
import { Overview } from "./Overview";
import { useTripWrites } from "./useTripWrites";

const SwapPanel = dynamic(() => import("./SwapPanel").then((m) => m.SwapPanel), { ssr: false });
const TripChat = dynamic(() => import("./TripChat").then((m) => m.TripChat), { ssr: false });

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
  const locale = useLocale();
  const t = useT();
  const tx = t.trip;
  const [trip, setTrip] = useState(initialTrip);
  // o que se grava na viagem segue o idioma dela (sem lang = português), não o da tela
  const contentT = getDict(localeOrDefault(trip.lang)).trip;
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

  const showWholeDay = useCallback(() => setZoomTo(undefined), []);
  const { patching, writeLock, conflictedRef, loadLatest, patchTrip, handleUndo, applyReviewOps, onChatTurn, chatHistoryKey, bumpChatHistory } =
    useTripWrites({ trip, setTrip, showWholeDay, showToast, showProgress });
  // a revisão do viajante experiente: só para quem edita (fora do link compartilhado e da leitura)
  const review = useTripReview({ trip, enabled: showChat, loadLatest, showToast, applyOps: applyReviewOps, onLogged: bumpChatHistory });
  const refreshReview = review.refresh;
  const onTurn = useCallback(
    (effect: TurnEffect) => {
      // a agente fechou um achado na conversa
      if (effect.review) void refreshReview().catch(() => undefined);
      return onChatTurn(effect);
    },
    [refreshReview, onChatTurn],
  );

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

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <TripHeader
        trip={trip}
        readOnly={readOnly}
        busy={patching}
        showToast={showToast}
        onRename={(title) => patchTrip({ kind: "renameTrip", title }, tx.renamed, false)}
        onShareToken={(shareToken) => setTrip((prev) => ({ ...prev, shareToken }))}
        showChat={showChat}
        chatOpen={chatOpen}
        agentWorking={agentWorking}
        onToggleChat={toggleChat}
        menuOpen={mobileMenuOpen}
        onMenuOpen={setMobileMenuOpen}
        tab={tab}
        onPickTab={pickTab}
        mapOpen={mobileMapOpen}
        onToggleMap={() => setMobileMapOpen((v) => !v)}
      />

      {tab === "roteiro" && mobileMapOpen && (
        <div className="relative h-[28vh] min-h-[200px] flex-none border-b border-line lg:hidden print:hidden">
          <div id="trip-map-mobile" aria-hidden="true" className="absolute inset-0" />
          {resetZoom}
        </div>
      )}

      <div id="main-content" className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {tab === "roteiro" ? (
          <div id="panel-roteiro" role="tabpanel" aria-labelledby="tab-roteiro" className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <DayList trip={trip} byId={byId} currentDay={day.n} showLogistics={showLogistics} reviewByDay={reviewByDay} onPick={pickDay} />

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
                    onEdit: (index, patch) => patchTrip({ kind: "updateItem", day: day.n, index, patch }, tx.itemSaved),
                    onMoveDay: (index, toDay, slot, patch?: ItemPatch) => patchTrip(moveOps(day.n, index, toDay, slot, patch), patch ? tx.savedAndMoved(toDay) : tx.movedTo(toDay)),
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
          onTurn={onTurn}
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
