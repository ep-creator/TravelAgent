"use client";

import { useState } from "react";
import type { Place } from "@/lib/tools/places";
import { formatItemPrice } from "@/lib/trip/budget";
import { formatDuration, legGuidance, mealNote } from "@/lib/trip/display/dayview";
import { SLOTS, type Day, type Slot } from "@/lib/trip/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { numberFmt, ratingFmt as ratingFmtOf } from "@/lib/i18n/format";
import { kindLabel } from "@/lib/trip/display/view";
import { PlacePhoto } from "../PlacePhoto";


/**
 * Uma linha da linha do tempo do dia. Âncora: nome maior, duração, ingresso e dica.
 * Refeição: discreta, recuada sob a âncora; quando não vem logo depois dela, diz perto de qual fica.
 * Hospedagem (check-in, gerado pelo código a partir do hotel): linha discreta, só com o botão de remover.
 */
export function ItemRow({
  day,
  index: i,
  totalItems,
  place,
  num,
  currency,
  activeId,
  zoomTo,
  days,
  busy = false,
  onHover,
  onPick,
  onSwap,
  onMove,
  onEdit,
  onMoveDay,
  onRemove,
  printMode = false,
}: {
  day: Day;
  index: number;
  totalItems?: number;
  place?: Place;
  /** número do pino no mapa (só itens com lugar) */
  num: number | null;
  currency: string;
  activeId?: string;
  zoomTo?: string;
  days?: { n: number; title: string }[];
  busy?: boolean;
  onHover?: (id?: string) => void;
  onPick?: (placeId: string | null) => void;
  onSwap?: (index: number) => void;
  onMove?: (toIndex: number) => void;
  onEdit?: (patch: { title: string; note: string; tip: string | null; slot: Slot; time?: string | null; durationMin: number | null }) => void;
  onMoveDay?: (toDay: number, slot: Slot) => void;
  onRemove?: () => void;
  printMode?: boolean;
}) {
  const it = day.items[i];
  const locale = useLocale();
  const t = useT();
  const tx = t.item;
  const numFmt = numberFmt(locale);
  const ratingFmt = ratingFmtOf(locale);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(it.title);
  const [note, setNote] = useState(it.note);
  const [tip, setTip] = useState(it.tip ?? "");
  const [slot, setSlot] = useState<Slot>(it.slot);
  const [time, setTime] = useState(it.time ?? "");
  const [targetDay, setTargetDay] = useState<number>(day.n);
  const [durationMin, setDurationMin] = useState(it.durationMin ? String(it.durationMin) : "");

  const startEdit = () => {
    setTitle(it.title);
    setNote(it.note);
    setTip(it.tip ?? "");
    setSlot(it.slot);
    setTime(it.time ?? "");
    setTargetDay(day.n);
    setDurationMin(it.durationMin ? String(it.durationMin) : "");
    setEditing(true);
  };

  const active = place && place.id === activeId;
  const zoomed = !!place && place.id === zoomTo;
  const pickable = !!place && !!onPick && !printMode && !editing;
  const anchor = it.role === "anchor";
  const meal = it.role === "meal";
  const lodging = it.role === "lodging";
  // o check-in vem do hotel escolhido: não se edita, troca nem move na tela, só se remove
  const swapAction = lodging ? undefined : onSwap;
  const editAction = lodging ? undefined : onEdit;
  const moveAction = lodging ? undefined : onMove;
  const moveDayAction = lodging ? undefined : onMoveDay;
  const nearNote = mealNote(day, i, locale);
  const total = totalItems ?? day.items.length;
  // um vizinho também não troca de lugar com o check-in: sem seta para o lado dele
  const canMoveUp = !!moveAction && i > 0 && day.items[i - 1]?.role !== "lodging";
  const canMoveDown = !!moveAction && i < total - 1 && day.items[i + 1]?.role !== "lodging";

  if (editing) {
    return (
      <li className="border-b border-line bg-surface/70 px-4 py-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const cleanTitle = title.trim();
            if (!cleanTitle || busy) return;
            if (targetDay !== day.n && moveDayAction) {
              moveDayAction(targetDay, slot);
              setEditing(false);
              return;
            }
            const parsedDur = durationMin.trim() ? Number(durationMin.trim()) : null;
            const validDur = parsedDur !== null && Number.isFinite(parsedDur) && parsedDur >= 5 && parsedDur <= 720 ? Math.round(parsedDur) : null;
            const cleanTime = /^\d{2}:\d{2}$/.test(time.trim()) ? time.trim() : null;
            onEdit?.({
              title: cleanTitle,
              note: note.trim(),
              tip: tip.trim() || null,
              slot,
              time: cleanTime,
              durationMin: validDur,
            });
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
          className="flex flex-col gap-3"
        >
          <div className="grid gap-2.5 sm:grid-cols-[1fr_auto_auto]">
            <div>
              <label htmlFor={`edit-title-${day.n}-${i}`} className="sr-only">
                {tx.titleLabel}
              </label>
              <input
                id={`edit-title-${day.n}-${i}`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={120}
                placeholder={tx.titlePlaceholder}
                className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-[15px]"
              />
            </div>
            <select
              aria-label={tx.slot}
              value={slot}
              onChange={(e) => setSlot(e.target.value as Slot)}
              className="min-h-10 rounded-xl border border-line-strong bg-bg px-3 text-base text-ink focus-visible:border-ink focus-visible:ring-2 focus-visible:ring-accent/30 sm:text-sm"
            >
              {SLOTS.map((s) => (
                <option key={s} value={s} className="bg-surface text-ink">
                  {t.slots[s]}
                </option>
              ))}
            </select>
            {days && days.length > 1 && moveDayAction && (
              <select
                aria-label={tx.moveToDay}
                value={targetDay}
                onChange={(e) => setTargetDay(Number(e.target.value))}
                className="min-h-10 rounded-xl border border-line-strong bg-bg px-3 text-base text-ink focus-visible:border-ink focus-visible:ring-2 focus-visible:ring-accent/30 sm:text-sm"
              >
                {days.map((d) => (
                  <option key={d.n} value={d.n} className="bg-surface text-ink">
                    {t.trip.dayN(d.n)}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-[1fr_110px_110px]">
            <div>
              <label htmlFor={`edit-note-${day.n}-${i}`} className="sr-only">
                {tx.description}
              </label>
              <textarea
                id={`edit-note-${day.n}-${i}`}
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={tx.notePlaceholder}
                className="w-full resize-none rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor={`edit-time-${day.n}-${i}`} className="sr-only">
                {tx.time}
              </label>
              <input
                id={`edit-time-${day.n}-${i}`}
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base tabular-nums text-ink outline-none focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor={`edit-dur-${day.n}-${i}`} className="sr-only">
                {tx.duration}
              </label>
              <input
                id={`edit-dur-${day.n}-${i}`}
                type="number"
                min={5}
                max={720}
                step={5}
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                placeholder="Min…"
                className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base tabular-nums text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <input
              aria-label={tx.tip}
              maxLength={300}
              value={tip}
              onChange={(e) => setTip(e.target.value)}
              placeholder={tx.tipPlaceholder}
              className="min-w-0 flex-1 rounded-xl border border-line-strong bg-bg px-3 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
            />
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setEditing(false)} className="btn-press min-h-9 rounded-full border border-line-strong px-3.5 text-xs hover:bg-soft">
                {tx.cancel}
              </button>
              <button type="submit" disabled={busy || !title.trim()} className="btn-press min-h-9 rounded-full bg-ink px-4 text-xs font-semibold text-bg disabled:opacity-50">
                {tx.save}
              </button>
            </div>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li
      onMouseEnter={() => place && onHover?.(place.id)}
      onMouseLeave={() => onHover?.(undefined)}
      onClick={(e) => {
        // a linha inteira aproxima o mapa; botões e links dentro dela fazem o próprio trabalho
        if (!pickable || (e.target as HTMLElement).closest("button, a")) return;
        onPick!(place!.id);
      }}
      className={`item-row cv-auto grid ${pickable ? "cursor-pointer" : ""} ${zoomed ? "bg-soft ring-1 ring-inset ring-accent/30" : ""} grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-b border-line ${meal || lodging ? "py-3.5" : "py-5"} transition-colors @[600px]:grid-cols-[92px_minmax(0,1fr)_auto] ${active && !zoomed ? "bg-soft/60" : ""}`}
      style={{ "--i": i } as React.CSSProperties}
    >
      <span
        className={`col-span-2 pt-0.5 @[600px]:col-span-1 ${
          it.time
            ? "text-[15px] font-semibold tabular-nums text-ink"
            : meal || lodging
              ? "text-[13px] font-medium text-muted"
              : "text-[13px] tabular-nums text-muted"
        }`}
      >
        {it.time
          ? it.time
          : lodging
            ? tx.lodging
            : meal
            ? it.slot === "morning"
              ? tx.breakfast
              : it.slot === "lunch"
                ? tx.lunch
                : tx.dinner
            : it.durationMin != null
              ? formatDuration(it.durationMin)
              : tx.suggestion}
      </span>
      <div className={`min-w-0 ${meal ? "border-l border-line-strong pl-4 @[600px]:ml-4" : ""}`}>
        <div className={place?.image ? "flex items-start gap-3.5" : ""}>
          <div className="min-w-0 flex-1">
            <p
              className={`flex items-baseline gap-2.5 ${
                anchor ? "font-serif text-[25px] leading-tight" : meal || lodging ? "text-[15px] text-ink-2" : "text-[17px] font-semibold"
              }`}
            >
              {num && (
                <span
                  className={`grid flex-none translate-y-[-1px] place-items-center rounded-full font-sans font-semibold tabular-nums text-bg ${
                    meal ? "h-5 w-5 bg-muted text-[11px]" : "h-6 w-6 bg-accent text-xs"
                  }`}
                >
                  {num}
                </span>
              )}
              {pickable ? (
                <button
                  type="button"
                  aria-pressed={zoomed}
                  onFocus={() => place && onHover?.(place.id)}
                  onBlur={() => onHover?.(undefined)}
                  onClick={() => onPick!(place!.id)}
                  className="text-left underline-offset-4 hover:underline"
                >
                  {it.title}
                  <span className="sr-only">{zoomed ? tx.mapWholeDay : tx.mapShow}</span>
                </button>
              ) : (
                <span className={place || anchor ? "" : "font-normal text-ink-2"}>{it.title}</span>
              )}
            </p>
            {nearNote && <p className="mt-0.5 text-[13px] text-muted">{nearNote.charAt(0).toUpperCase() + nearNote.slice(1)}</p>}
            {anchor && (it.durationMin != null || it.price) && (
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm tabular-nums text-ink-2">
                {it.durationMin != null && <span>{formatDuration(it.durationMin)}</span>}
                {it.price && <span>{tx.ticket} {formatItemPrice(it.price, currency, locale)}</span>}
              </p>
            )}
            {!anchor && (it.durationMin != null || it.price) && (
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm tabular-nums text-muted">
                {it.durationMin != null && <span>{formatDuration(it.durationMin)}</span>}
                {it.price && <span>{formatItemPrice(it.price, currency, locale)}</span>}
              </p>
            )}
            {it.note && <p className={`mt-1 leading-relaxed text-ink-2 ${meal || lodging ? "text-sm" : "text-[15px]"}`}>{it.note}</p>}
            {it.tip && (
              <p className="mt-2 rounded-xl bg-soft/65 px-3 py-1.5 text-[14px] leading-relaxed text-ink">
                <span className="font-semibold">{tx.tipPrefix}</span> {it.tip}
              </p>
            )}
            {place && (
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                <span>{kindLabel(place.kind, locale)}</span>
                {place.rating !== undefined && (
                  <span className="inline-flex items-center gap-0.5 tabular-nums">
                    {ratingFmt.format(place.rating)}
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="translate-y-[-0.5px]">
                      <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z" />
                    </svg>
                    {place.reviews ? ` (${numFmt.format(place.reviews)})` : ""}
                  </span>
                )}
                {place.cuisine && <span>{place.cuisine}</span>}
                {it.walkMinFromPrev != null &&
                  (() => {
                    const g = legGuidance(it.walkMinFromPrev, locale);
                    return (
                      <span className={`tabular-nums ${g.mode === "transit" ? "font-medium text-ink-2" : ""}`}>
                        {g.label}
                      </span>
                    );
                  })()}
                {place.openingHours && <span>{tx.hours(place.openingHours)}</span>}
                {place.website && !printMode && (
                  <a href={place.website} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">
                    {tx.website}
                  </a>
                )}
              </p>
            )}
            {place?.description && !it.note.includes(place.description) && (
              <p className="mt-1 line-clamp-2 text-[13px] text-muted">{place.description}</p>
            )}
          </div>
          {!printMode && (
            <PlacePhoto
              src={place?.image}
              alt={it.title}
              className={
                anchor
                  ? "h-18 w-22 flex-none rounded-xl bg-soft object-cover @[600px]:h-24 @[600px]:w-32"
                  : "h-14 w-16 flex-none rounded-lg bg-soft object-cover"
              }
            />
          )}
        </div>
      </div>
      {!printMode && (swapAction || editAction || moveAction || onRemove) && (
        <div className="col-span-2 mt-2 flex flex-row flex-wrap items-center justify-between gap-2 @[600px]:col-span-1 @[600px]:mt-0 @[600px]:flex-col @[600px]:items-end @[600px]:justify-start @[600px]:gap-1.5">
          {swapAction && (
            <button type="button" disabled={busy} onClick={() => swapAction(i)} className="btn-press h-fit min-h-10 rounded-full border border-line-strong px-4 text-sm hover:border-ink hover:bg-soft disabled:opacity-50">
              {tx.swap}
            </button>
          )}
          <div className="flex items-center gap-1">
            {editAction && (
              <button type="button" disabled={busy} onClick={startEdit} className="btn-press min-h-9 rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50">
                {tx.edit}
              </button>
            )}
            {moveAction && canMoveUp && (
              <button
                type="button"
                disabled={busy}
                aria-label={tx.moveUp}
                onClick={() => moveAction(i - 1)}
                className="btn-press grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink disabled:opacity-50"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            )}
            {moveAction && canMoveDown && (
              <button
                type="button"
                disabled={busy}
                aria-label={tx.moveDown}
                onClick={() => moveAction(i + 1)}
                className="btn-press grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink disabled:opacity-50"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12l7 7 7-7" />
                </svg>
              </button>
            )}
            {onRemove && (
              <button
                type="button"
                disabled={busy}
                aria-label={tx.remove}
                onClick={onRemove}
                className="btn-press grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-soft hover:text-warn disabled:opacity-50"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
