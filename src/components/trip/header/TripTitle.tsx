"use client";

import { useMemo, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/client";
import { tripSubtitle } from "@/lib/trip/display/view";
import type { Trip } from "@/lib/trip/schema";
import { PlacePhoto } from "../../PlacePhoto";

/** Capa, nome da viagem (com o renomear) e o resumo em números. `onRename` devolve se gravou. */
export function TripTitle({ trip, readOnly, busy, onRename }: { trip: Trip; readOnly: boolean; busy: boolean; onRename: (title: string) => Promise<boolean> }) {
  const locale = useLocale();
  const tx = useT().trip;
  const [renamingTrip, setRenamingTrip] = useState(false);
  const [tripTitleDraft, setTripTitleDraft] = useState("");

  const { heroCover, placedStops, basesCount, climateStat } = useMemo(() => {
    const cover = trip.coverImage ?? trip.places.find((p) => p.image)?.image;
    const stops = trip.days.reduce((n, d) => n + d.items.filter((it) => it.placeId && it.role !== "meal").length, 0);
    const bases = trip.frame?.bases.length ?? 1;
    const climate = trip.climate?.ok ? ` · ~${Math.round(trip.climate.avgHighC)}°/${Math.round(trip.climate.avgLowC)}°` : "";
    return { heroCover: cover, placedStops: stops, basesCount: bases, climateStat: climate };
  }, [trip]);

  const tripTitle = trip.title?.trim() || trip.profile.destination?.name || tx.yourTrip;

  return (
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
              if (!clean || busy) return;
              const ok = await onRename(clean);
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
            <button type="submit" disabled={busy || !tripTitleDraft.trim()} className="btn-press min-h-9 rounded-full bg-ink px-4 text-xs font-semibold text-bg disabled:opacity-50">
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
  );
}
