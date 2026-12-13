"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { getDict } from "@/lib/i18n/dict";
import { useLocale, useT } from "@/lib/i18n/client";
import { numberFmt } from "@/lib/i18n/format";
import { localeOrDefault } from "@/lib/i18n/locale";
import { qualityScore, type Place } from "@/lib/tools/places";
import { currencyOf } from "@/lib/trip/budget";
import { isMealKind } from "@/lib/trip/build/meals";
import { badgeLabel, dayHeader, dayMobilitySummary } from "@/lib/trip/display/dayview";
import { analyzeDay } from "@/lib/trip/display/insights";
import { kindLabel } from "@/lib/trip/display/view";
import type { Day, Item, Slot, Trip } from "@/lib/trip/schema";
import { PlacePhoto } from "../PlacePhoto";
import { ItemRow } from "./ItemRow";

const AddStopForm = dynamic(() => import("./AddStopForm").then((m) => m.AddStopForm), { ssr: false });

/** Um dia do roteiro: título, sugestões, atrações da base e a linha do tempo. `printMode`: a versão do PDF, só leitura. */
export function DayTimeline({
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
        .sort((a, b) => qualityScore(b) - qualityScore(a)),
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
