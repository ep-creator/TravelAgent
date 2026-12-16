"use client";

import type { Place } from "@/lib/tools/places";
import { formatItemPrice } from "@/lib/trip/budget";
import { legGuidance, mealNote } from "@/lib/trip/display/dayview";
import type { Day } from "@/lib/trip/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatDuration, numberFmt, ratingFmt as ratingFmtOf } from "@/lib/i18n/format";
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
  busy = false,
  onHover,
  onPick,
  onSwap,
  onMove,
  onEdit,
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
  busy?: boolean;
  onHover?: (id?: string) => void;
  onPick?: (placeId: string | null) => void;
  onSwap?: (index: number) => void;
  onMove?: (toIndex: number) => void;
  /** Abre o formulário desta atividade. */
  onEdit?: () => void;
  onRemove?: () => void;
  printMode?: boolean;
}) {
  const it = day.items[i];
  const locale = useLocale();
  const t = useT();
  const tx = t.item;
  const numFmt = numberFmt(locale);
  const ratingFmt = ratingFmtOf(locale);
  const active = place && place.id === activeId;
  const zoomed = !!place && place.id === zoomTo;
  const pickable = !!place && !!onPick && !printMode;
  const anchor = it.role === "anchor";
  const meal = it.role === "meal";
  const lodging = it.role === "lodging";
  // o check-in vem do hotel escolhido: não se edita, troca nem move na tela, só se remove
  const swapAction = lodging ? undefined : onSwap;
  const editAction = lodging ? undefined : onEdit;
  const moveAction = lodging ? undefined : onMove;
  // sem horário, a coluna do horário mostra a duração; nos outros casos ela fica embaixo do título
  const duration = it.durationMin != null ? formatDuration(it.durationMin, { estimate: true }) : null;
  const durationInColumn = !it.time && !meal && !lodging;
  const durationBelow = durationInColumn ? null : duration;
  const nearNote = mealNote(day, i, locale);
  const total = totalItems ?? day.items.length;
  // um vizinho também não troca de lugar com o check-in: sem seta para o lado dele
  const canMoveUp = !!moveAction && i > 0 && day.items[i - 1]?.role !== "lodging";
  const canMoveDown = !!moveAction && i < total - 1 && day.items[i + 1]?.role !== "lodging";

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
            : (duration ?? tx.suggestion)}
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
            {anchor && (durationBelow || it.price) && (
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm tabular-nums text-ink-2">
                {durationBelow && <span>{durationBelow}</span>}
                {it.price && <span>{tx.ticket} {formatItemPrice(it.price, currency, locale)}</span>}
              </p>
            )}
            {!anchor && (durationBelow || it.price) && (
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm tabular-nums text-muted">
                {durationBelow && <span>{durationBelow}</span>}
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
              <button type="button" disabled={busy} onClick={editAction} className="btn-press min-h-9 rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50">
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
                className="btn-press grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink disabled:opacity-50"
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
