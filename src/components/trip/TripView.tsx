"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sourceMark } from "@/lib/frame/client";
import { focusOf } from "@/lib/map/focus";
import type { MapPoint } from "@/lib/map/points";
import { useMapMode } from "@/lib/map/view";
import { MONTH_NAMES } from "@/lib/chat/notes";
import { placeParts } from "@/lib/profile-rows";
import type { Place } from "@/lib/tools/places";
import { currencyOf, estimateBudget, formatRange, peopleOf } from "@/lib/trip/budget";
import { dayHeader, dayMapPoints, dayMobilitySummary } from "@/lib/trip/dayview";
import type { TripEdit } from "@/lib/trip/edit";
import { analyzeDay } from "@/lib/trip/insights";
import { eventsSearchUrl, flightsSearchUrl, staysSearchUrl } from "@/lib/trip/links";
import { isMealKind } from "@/lib/trip/meals";
import type { Day, Item, Slot, Trip } from "@/lib/trip/schema";
import { KIND_LABEL, tripSubtitle } from "@/lib/trip/view";
import { nextZoom } from "@/lib/trip/zoom";
import { PlacePhoto } from "../PlacePhoto";
import { SiteHeader } from "../SiteHeader";
import { AddStopForm } from "./AddStopForm";
import { ItemRow } from "./ItemRow";
import { Logistics } from "./Logistics";
import { RefineDrawer, type RefineMode } from "./RefineDrawer";
import { SwapPanel } from "./SwapPanel";


type Tab = "roteiro" | "visao";

/** Na lista de dias, a Logística vem antes do dia 1 (só em viagem com esqueleto). */
const LOGISTICS = 0;

/** Pinos da Logística: as bases, numeradas na ordem da rota. */
function basePoints(trip: Trip): MapPoint[] {
  return (trip.frame?.bases ?? []).map((b, i) => ({ id: `base:${b.id}`, name: b.name, latitude: b.latitude, longitude: b.longitude, label: String(i + 1) }));
}

export function TripView({ initialTrip }: { initialTrip: Trip }) {
  const [trip, setTrip] = useState(initialTrip);
  const [tab, setTab] = useState<Tab>("roteiro");
  // viagem com esqueleto abre na Logística; as antigas, no dia 1
  const [dayN, setDayN] = useState(initialTrip.frame ? LOGISTICS : 1);
  const [activeId, setActiveId] = useState<string>();
  // atividade em foco no mapa (clique na linha do tempo)
  const [zoomTo, setZoomTo] = useState<string>();
  const [swapAt, setSwapAt] = useState<{ day: number; index: number } | null>(null);
  const [refineMode, setRefineMode] = useState<RefineMode | null>(null);
  const [addingStop, setAddingStop] = useState(false);
  const [patching, setPatching] = useState(false);
  const [toast, setToast] = useState<{ msg: string; canUndo?: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const undoTripRef = useRef<Trip | null>(null);

  const showToast = useCallback((msg: string, opts?: { ms?: number; canUndo?: boolean }) => {
    setToast({ msg, canUndo: opts?.canUndo });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), opts?.ms ?? 3500);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const patchTrip = useCallback(
    async (edit: TripEdit, toastMsg: string, allowUndo = true) => {
      setPatching(true);
      try {
        const res = await fetch(`/api/trips/${trip.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(edit),
        });
        const body = (await res.json()) as Trip & { error?: string };
        if (!res.ok) throw new Error(body.error ?? "Não consegui salvar a alteração.");
        if (allowUndo) undoTripRef.current = trip;
        else undoTripRef.current = null;
        setTrip(body);
        setZoomTo(undefined);
        showToast(toastMsg, { canUndo: allowUndo, ms: allowUndo ? 5500 : 3500 });
        return true;
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Não consegui salvar a alteração.", { ms: 4000 });
        return false;
      } finally {
        setPatching(false);
      }
    },
    [trip, showToast],
  );

  const handleUndo = useCallback(() => {
    const prev = undoTripRef.current;
    if (!prev || patching) return;
    void patchTrip({ kind: "restore", days: prev.days, places: prev.places }, "Alteração desfeita.", false);
  }, [patching, patchTrip]);

  const byId = useMemo(() => new Map(trip.places.map((p) => [p.id, p])), [trip.places]);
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
    // no celular o mapa fica no topo: leva a pessoa até ele
    if (placeId && window.innerWidth < 1024) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("trip-map-mobile")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    }
  };
  const resetZoom = zoomTo && tab === "roteiro" && (
    <button
      type="button"
      onClick={() => setZoomTo(undefined)}
      className="btn-press option-in pointer-events-auto absolute left-4 top-4 z-10 min-h-11 rounded-full border border-line-strong bg-surface px-4 text-sm shadow-sm hover:bg-soft"
    >
      Ver o dia inteiro
    </button>
  );

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Link copiado. Quem abrir vê este mesmo roteiro.");
    } catch {
      showToast(`Copie o endereço: ${window.location.href}`);
    }
  };

  const { heroCover, placedStops, basesCount, climateStat } = useMemo(() => {
    const cover = trip.coverImage ?? trip.places.find((p) => p.image)?.image;
    const stops = trip.days.reduce((n, d) => n + d.items.filter((it) => it.placeId && it.role !== "meal").length, 0);
    const bases = trip.frame?.bases.length ?? 1;
    const climate = trip.climate?.ok ? ` · ~${Math.round(trip.climate.avgHighC)}°/${Math.round(trip.climate.avgLowC)}°` : "";
    return { heroCover: cover, placedStops: stops, basesCount: bases, climateStat: climate };
  }, [trip]);

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <div className="pointer-events-auto print:hidden">
        <SiteHeader compact>
          <Link href="/chat" className="btn-press hidden min-h-11 items-center rounded-full border border-line-strong px-4 hover:bg-soft sm:inline-flex">
            Conversa
          </Link>
          <button
            type="button"
            onClick={() => setRefineMode({ scope: "trip" })}
            className="btn-press btn-lift min-h-11 rounded-full bg-accent px-4 font-semibold text-bg"
          >
            Ajustar viagem
          </button>
          <button type="button" onClick={share} className="btn-press min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft">
            Compartilhar
          </button>
          <button type="button" onClick={() => window.print()} className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft sm:inline-flex sm:items-center">
            Baixar PDF
          </button>
        </SiteHeader>
      </div>

      <div className="pointer-events-auto flex flex-none flex-wrap items-end justify-between gap-x-8 gap-y-4 border-b border-line bg-bg px-6 pt-5 lg:px-8">
        <div className="flex items-center gap-4 pb-4">
          {heroCover && (
            <div className="h-16 w-24 shrink-0 overflow-hidden rounded-2xl border border-line bg-soft sm:h-20 sm:w-32">
              <PlacePhoto src={heroCover} alt="" className="h-full w-full object-cover" />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-serif text-[clamp(36px,4.5vw,52px)] leading-[0.95] tracking-tight">{dest?.name ?? "Sua viagem"}</h1>
            <p className="mt-1.5 text-ink-2">{tripSubtitle(trip)}</p>
            <p className="mt-1 text-xs tabular-nums text-muted">
              {trip.days.length} {trip.days.length === 1 ? "dia" : "dias"} · {basesCount} {basesCount === 1 ? "base" : "bases"} ·{" "}
              {placedStops} {placedStops === 1 ? "parada no mapa" : "paradas no mapa"}
              {climateStat}
            </p>
          </div>
        </div>
        <div role="tablist" aria-label="Seções da viagem" className="flex gap-6 print:hidden">
          {(
            [
              ["roteiro", "Roteiro"],
              ["visao", "Visão geral"],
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
              className={`tab relative min-h-11 pb-4 text-[15px] ${tab === id ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative h-[34vh] flex-none lg:hidden print:hidden">
        <div id="trip-map-mobile" aria-hidden="true" className="absolute inset-0" />
        {resetZoom}
      </div>

      <div id="main-content" className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {tab === "roteiro" ? (
          <div id="panel-roteiro" role="tabpanel" aria-labelledby="tab-roteiro" className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <nav aria-label="Dias" className="pointer-events-auto flex flex-none gap-1.5 overflow-x-auto border-b border-line bg-bg px-4 py-3 lg:w-[264px] lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-0 lg:py-5 print:hidden">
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
                    <span className="block text-xs text-muted">Antes de tudo</span>
                    <span className={`block text-[15px] ${showLogistics ? "font-semibold" : ""}`}>Logística</span>
                  </div>
                </button>
              )}
              {trip.days.map((d) => {
                const dayThumb = d.items.map((it) => (it.placeId ? byId.get(it.placeId) : undefined)).find((p) => p?.image);
                const stopCount = d.items.filter((it) => it.placeId && it.role !== "meal").length;
                const microLabel =
                  d.type === "travel"
                    ? "Deslocamento"
                    : stopCount === 0
                      ? "Sem paradas"
                      : `${stopCount} ${stopCount === 1 ? "parada" : "paradas"}`;
                const isCurrent = !showLogistics && d.n === day.n;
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
                        <span className="text-muted">Dia {d.n}</span>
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

            <section key={showLogistics ? "logistica" : day.n} className="day-in pointer-events-auto min-w-0 flex-1 overflow-y-auto bg-bg px-6 py-7 lg:px-10 print:hidden">
              {showLogistics ? (
                <Logistics trip={trip} />
              ) : (
                <DayTimeline
                  trip={trip}
                  day={day}
                  byId={byId}
                  activeId={activeId}
                  zoomTo={zoomTo}
                  busy={patching}
                  addingStop={addingStop}
                  onToggleAddStop={() => setAddingStop((v) => !v)}
                  onOpenRefine={(initialInstruction) =>
                    setRefineMode({ scope: "day", day: day.n, dayTitle: day.title, ...(initialInstruction ? { initialInstruction } : {}) })
                  }
                  onHover={(id) => scheduleHover(id, id ? null : undefined)}
                  onHoverPool={(pl) => scheduleHover(pl?.id, pl ?? null)}
                  onPick={pickStop}
                  onSwap={(index) => setSwapAt({ day: day.n, index })}
                  onMove={(index, toIndex) => void patchTrip({ kind: "moveItem", day: day.n, index, toIndex }, "Ordem atualizada.")}
                  onEdit={(index, patch) => void patchTrip({ kind: "updateItem", day: day.n, index, patch }, "Atividade salva.")}
                  onMoveDay={(index, toDay, slot) => void patchTrip({ kind: "moveToDay", fromDay: day.n, index, toDay, slot }, `Movido para o Dia ${toDay}.`)}
                  onRemove={(index) => void patchTrip({ kind: "removeItem", day: day.n, index }, "Atividade removida.")}
                  onAddStop={async (stop) => {
                    clearTimeout(hoverTimerRef.current);
                    setHoveredPoolPlace(null);
                    setActiveId(undefined);
                    const ok = await patchTrip({ kind: "addItem", day: day.n, ...stop }, "Parada adicionada ao dia.");
                    if (ok) setAddingStop(false);
                  }}
                  onSwapDay={(toDay) => void patchTrip({ kind: "swapDays", dayA: day.n, dayB: toDay }, `Dia ${day.n} trocado com o Dia ${toDay}.`)}
                />
              )}
            </section>
          </div>
        ) : (
          <section id="panel-visao" role="tabpanel" aria-labelledby="tab-visao" className="day-in pointer-events-auto min-w-0 flex-1 overflow-y-auto bg-bg px-6 py-8 lg:px-12 print:hidden">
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
            <Logistics trip={trip} />
          </section>
        )}
        {trip.days.map((d) => (
          <section key={d.n} className="break-inside-avoid-page px-2 py-4">
            <DayTimeline trip={trip} day={d} byId={byId} printMode />
          </section>
        ))}
        <Overview trip={trip} />
      </div>

      {swapAt && (
        <SwapPanel
          trip={trip}
          at={swapAt}
          onClose={() => setSwapAt(null)}
          onApplied={(next) => {
            undoTripRef.current = trip;
            setTrip(next);
            setSwapAt(null);
            showToast("Trocado. A caminhada do dia foi recalculada.", { canUndo: true, ms: 5500 });
          }}
          onMakeFree={async () => {
            const target = swapAt;
            setSwapAt(null);
            await patchTrip(
              {
                kind: "updateItem",
                day: target.day,
                index: target.index,
                patch: { title: "Tempo livre", note: "Período livre no ritmo de vocês.", tip: null, durationMin: null, placeId: null },
              },
              "Horário deixado livre.",
            );
          }}
          onRemove={async () => {
            const target = swapAt;
            setSwapAt(null);
            await patchTrip({ kind: "removeItem", day: target.day, index: target.index }, "Atividade removida.");
          }}
        />
      )}

      {refineMode && (
        <RefineDrawer
          key={refineMode.scope === "day" ? `day-${refineMode.day}-${refineMode.initialInstruction ?? ""}` : "trip"}
          trip={trip}
          mode={refineMode}
          onClose={() => setRefineMode(null)}
          onRefined={(next, summary) => {
            undoTripRef.current = trip;
            setTrip(next);
            setRefineMode(null);
            setZoomTo(undefined);
            showToast(summary, { canUndo: true, ms: 6500 });
          }}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="toast pointer-events-auto fixed bottom-6 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-full bg-ink px-5 py-3 text-sm text-bg shadow-lg print:hidden"
        >
          <span className="truncate">{toast.msg}</span>
          {toast.canUndo && (
            <button type="button" onClick={handleUndo} className="flex-none font-semibold underline underline-offset-4">
              Desfazer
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
  onAddStop?: (stop: { slot: Slot; title: string; note: string; tip?: string; role?: Item["role"]; place?: Place }) => void;
  onSwapDay?: (toDay: number) => void;
  printMode?: boolean;
}) {
  const currency = currencyOf(trip.profile);
  const head = dayHeader(trip, day);
  const insights = printMode ? [] : analyzeDay(trip, day);
  const sameBaseDays = trip.days.filter((d) => d.n !== day.n && (day.base === undefined || d.base === undefined || d.base === day.base));
  const dayChoices = trip.days.map((d) => ({ n: d.n, title: d.title }));
  const sources = new Set(trip.places.map((p) => p.source).filter(Boolean));
  const placeAttribution =
    sources.has("google") && sources.has("osm")
      ? "Lugares do Google Maps e OpenStreetMap"
      : sources.has("google")
        ? "Lugares do Google Maps"
        : "Lugares do OpenStreetMap";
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
  const basePoolName = head.base ?? trip.profile.destination?.name ?? "este destino";
  const visiblePool = showAllPool ? baseAttractionsPool : baseAttractionsPool.slice(0, 8);
  let n = 0;
  return (
    <div className="max-w-[720px]">
      <h2 className="font-serif text-[34px] leading-tight">
        <span className="tabular-nums text-muted">Dia {day.n}</span> {day.title}
      </h2>
      {(head.badge || head.base) && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[15px] text-ink-2">
          {head.badge && (
            <span className="rounded-full border border-line-strong px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink">{head.badge}</span>
          )}
          {head.base && (
            <span>
              Base em {head.base}
              {head.stay && <span className="text-muted"> · {head.stay}</span>}
            </span>
          )}
        </p>
      )}
      {day.summary && <p className="mt-2 max-w-[60ch] text-pretty text-ink-2">{day.summary}</p>}
      <p className="mt-2 text-sm tabular-nums text-muted">
        {dayMobilitySummary(day)}
        {trip.climate ? `. Clima típico: ${Math.round(trip.climate.avgHighC)} °C de máxima.` : "."}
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
              Ajustar dia com IA
            </button>
          )}
          {onToggleAddStop && (
            <button
              type="button"
              disabled={busy}
              onClick={onToggleAddStop}
              className="btn-press min-h-10 rounded-full border border-line-strong px-4 text-sm hover:border-ink hover:bg-soft disabled:opacity-50"
            >
              {addingStop ? "Fechar formulário" : "+ Adicionar parada"}
            </button>
          )}
          {onSwapDay && sameBaseDays.length > 0 && (
            <select
              aria-label="Trocar ordem com outro dia"
              value=""
              disabled={busy}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v) onSwapDay(v);
              }}
              className="min-h-10 rounded-full border border-line-strong bg-surface px-3.5 text-sm text-ink-2 disabled:opacity-50"
            >
              <option value="" className="bg-surface text-ink">
                Trocar dia com…
              </option>
              {sameBaseDays.map((d) => (
                <option key={d.n} value={d.n} className="bg-surface text-ink">
                  Dia {d.n} ({d.title})
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {!printMode && insights.length > 0 && (
        <div role="region" aria-label="Sugestões para este dia" className="mt-4 flex flex-col gap-2">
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
        <AddStopForm tripId={trip.id} dayN={day.n} busy={busy} onAdd={onAddStop} onCancel={() => onToggleAddStop?.()} />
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
                Mais atrações em {basePoolName}{" "}
                <span className="font-normal tabular-nums text-muted">({baseAttractionsPool.length})</span>
              </p>
              <p className="text-xs text-ink-2">Passe o mouse para ver em 3D no mapa ou adicione com 1 clique.</p>
            </div>
            <span className="rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-2">
              {poolOpen ? "Recolher" : "Explorar lista"}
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
                    className="flex items-start justify-between gap-2.5 rounded-xl border border-line bg-bg p-2.5 transition-colors hover:border-ink"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <PlacePhoto src={p.image} alt={p.name} className="h-12 w-12 flex-none rounded-lg bg-soft object-cover" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[14px] text-ink">{p.name}</p>
                        <p className="text-[11px] tabular-nums text-muted">
                          {KIND_LABEL[p.kind]}
                          {p.rating !== undefined ? ` · ${p.rating.toFixed(1).replace(".", ",")}★` : ""}
                          {p.reviews ? ` (${p.reviews.toLocaleString("pt-BR")})` : ""}
                        </p>
                        {(p.openingHours || p.description) && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-ink-2">{p.openingHours ?? p.description}</p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onAddStop({
                          slot: "afternoon",
                          role: "anchor",
                          title: p.name,
                          note: p.description ?? `${KIND_LABEL[p.kind]} em ${basePoolName}.`,
                          ...(p.openingHours ? { tip: `Horário: ${p.openingHours}.` } : {}),
                          place: p,
                        })
                      }
                      className="btn-press min-h-8 flex-none rounded-full bg-ink px-3 text-[11px] font-semibold text-bg hover:opacity-90 disabled:opacity-50"
                    >
                      + Adicionar ao dia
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
                  {showAllPool ? "Mostrar menos" : `Ver todas as ${baseAttractionsPool.length} atrações`}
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
      {!printMode && <p className="mt-4 text-xs text-muted">{placeAttribution}. Confira horários antes de ir.</p>}
    </div>
  );
}

function Overview({ trip }: { trip: Trip }) {
  const p = trip.profile;
  const dest = p.destination;
  const city = dest ? placeParts(dest).slice(0, 2).join(", ") : "";
  // mesma contagem do orçamento (tamanho informado ou padrão do tipo)
  const adults = p.party ? peopleOf(p).people : undefined;
  const month = trip.climate ? MONTH_NAMES[trip.climate.month - 1] : p.when?.month;
  const budget = estimateBudget(trip);
  const essentials = trip.overview.essentials;

  const gallery: { src: string; alt: string }[] = [];
  const seenImg = new Set<string>();
  const pushImg = (src: string | undefined, alt: string) => {
    if (!src || seenImg.has(src) || gallery.length >= 4) return;
    seenImg.add(src);
    gallery.push({ src, alt });
  };
  pushImg(trip.coverImage, dest?.name ?? "Destino");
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
          <h2 className="font-serif text-[26px]">Onde ficar</h2>
          <ul className="mt-3 flex flex-col gap-4">
            {trip.overview.neighborhoods.map((n) => (
              <li key={n.name}>
                <p className="font-semibold">{n.name}</p>
                <p className="text-[15px] text-ink-2">{n.why}</p>
                {dest && (
                  <a
                    href={staysSearchUrl({ city: `${n.name}, ${dest.name}`, startDate: p.when?.startDate, endDate: p.when?.endDate, adults })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-sm underline underline-offset-4 print:hidden"
                  >
                    Ver hospedagens nesse bairro
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="font-serif text-[26px]">Como chegar</h2>
          <p className="mt-3 text-[15px] text-ink-2">
            {p.origin
              ? `Busca de voos de ${p.origin} para ${dest?.name ?? "o destino"}, com as datas que vocês informaram.`
              : "Para a busca já vir com a origem preenchida, diga na conversa de onde vocês saem."}
          </p>
          {dest && (
            <a
              href={flightsSearchUrl({ origin: p.origin, destination: city, startDate: p.when?.startDate, endDate: p.when?.endDate })}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-semibold text-bg print:hidden"
            >
              Buscar voos
            </a>
          )}
          <p className="mt-2 text-xs text-muted">Os preços estimados estão no orçamento; confirme no site antes de comprar.</p>
        </section>

        <section>
          <h2 className="font-serif text-[26px]">Clima</h2>
          {trip.climate ? (
            <>
              <p className="mt-3 font-serif text-[44px] leading-none tabular-nums">
                {Math.round(trip.climate.avgHighC)}° <span className="text-muted">/ {Math.round(trip.climate.avgLowC)}°</span>
              </p>
              <p className="mt-2 text-[15px] tabular-nums text-ink-2">
                Média de {month} em {trip.climate.years[0]}–{trip.climate.years.at(-1)}. Chove em {Math.round(trip.climate.rainyDayShare * 10)} de cada 10 dias,
                cerca de {trip.climate.avgMonthlyRainMm} mm no mês.
              </p>
              <p className="mt-1 text-xs text-muted">{trip.climate.source}. É média histórica, não previsão.</p>
            </>
          ) : (
            <p className="mt-3 text-[15px] text-ink-2">Sem mês definido, o clima ficou de fora. Diga o mês na conversa e monte de novo.</p>
          )}
        </section>

        <section>
          <h2 className="font-serif text-[26px]">Antes de ir</h2>
          <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[15px] text-ink-2 marker:text-muted">
            {trip.overview.checklist.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {dest && (
            <a
              href={eventsSearchUrl({ city: dest.name, month })}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-block text-sm underline underline-offset-4 print:hidden"
            >
              Ver eventos em {dest.name}
              {month ? ` em ${month}` : ""}
            </a>
          )}
        </section>

        {budget && (
          <section className="md:col-span-2">
            <h2 className="font-serif text-[26px]">Orçamento estimado</h2>
            <p className="mt-1 text-[15px] text-ink-2">
              {trip.days.length} {trip.days.length === 1 ? "dia" : "dias"} e {budget.nights} {budget.nights === 1 ? "noite" : "noites"},{" "}
              {budget.peopleAssumed ? "considerando" : "para"} {budget.people} {budget.people === 1 ? "pessoa" : "pessoas"}.
            </p>
            <dl className="mt-4 max-w-[560px] border-t border-line">
              {budget.lines.map((l) => (
                <div key={l.key} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 text-[15px]">
                  <dt className="text-ink-2">{l.label}</dt>
                  <dd className="text-right tabular-nums">
                    {formatRange(l.range, budget.currency)}
                    {l.source && <span className="ml-2 whitespace-nowrap text-[11px] uppercase tracking-wide text-muted">{sourceMark(l.source)}</span>}
                  </dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-4 border-b border-ink py-3">
                <dt className="font-semibold">Total</dt>
                <dd className="font-serif text-[26px] leading-none tabular-nums">{formatRange(budget.total, budget.currency)}</dd>
              </div>
              {budget.people > 1 && (
                <div className="flex items-baseline justify-between gap-4 py-2 text-sm text-muted">
                  <dt>Por pessoa (estimado)</dt>
                  <dd className="tabular-nums">
                    ~
                    {formatRange(
                      { low: Math.round(budget.total.low / budget.people), high: Math.round(budget.total.high / budget.people) },
                      budget.currency,
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <p className="mt-2 text-xs text-muted">
              {trip.frame ? "“Google”: preço buscado no Google; “estimativa”: cálculo da agente." : "Valores estimados"} — confira nos links antes de comprar.
            </p>
          </section>
        )}

        {essentials && (
          <section className="border-t border-line pt-8 md:col-span-2">
            <h2 className="font-serif text-[26px]">Guia prático antes de embarcar</h2>
            <p className="mt-1 text-[15px] text-ink-2">Tudo o que costuma fazer diferença na prática antes e durante a viagem.</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  ["Documentos e visto", essentials.documents],
                  ["Dinheiro e gorjetas", essentials.money],
                  ["Tomadas e internet", essentials.connectivity],
                  ["Transporte e aeroporto", essentials.gettingAround],
                  ["O que levar na mala", essentials.packing],
                  ["Segurança e etiqueta", essentials.safetyAndEtiquette],
                  ["Reservas antecipadas", essentials.bookings],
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
        Lugares: OpenStreetMap (ODbL). Clima: Open-Meteo. Mapa: OpenFreeMap. Textos do roteiro escritos pela agente a partir desses dados.
      </p>
    </div>
  );
}
