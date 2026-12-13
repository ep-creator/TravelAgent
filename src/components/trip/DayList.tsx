"use client";

import { useT } from "@/lib/i18n/client";
import type { Place } from "@/lib/tools/places";
import type { Trip } from "@/lib/trip/schema";
import { PlacePhoto } from "../PlacePhoto";

/** Na lista de dias, a Logística vem antes do dia 1 (só em viagem com esqueleto). */
export const LOGISTICS = 0;

/** A lista de dias: ao lado no computador, uma faixa que rola no celular. */
export function DayList({
  trip,
  byId,
  currentDay,
  showLogistics,
  reviewByDay,
  onPick,
}: {
  trip: Trip;
  byId: Map<string, Place>;
  currentDay: number;
  /** A Logística está aberta: nenhum dia fica marcado. */
  showLogistics: boolean;
  /** Pontos abertos da revisão, por dia. */
  reviewByDay: Map<number, number>;
  /** O dia escolhido, ou `LOGISTICS`. */
  onPick: (n: number) => void;
}) {
  const t = useT();
  const tx = t.trip;
  return (
    <nav aria-label={tx.daysNav} className="pointer-events-auto flex flex-none gap-1.5 overflow-x-auto border-b border-line bg-bg px-4 py-3 lg:w-[264px] lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-0 lg:py-5 print:hidden">
      {trip.frame && (
        <button
          type="button"
          aria-current={showLogistics ? "true" : undefined}
          onClick={() => onPick(LOGISTICS)}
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
        const isCurrent = !showLogistics && d.n === currentDay;
        const reviewN = reviewByDay.get(d.n) ?? 0;
        return (
          <button
            key={d.n}
            type="button"
            aria-current={isCurrent ? "true" : undefined}
            onClick={() => onPick(d.n)}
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
  );
}
