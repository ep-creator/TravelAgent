"use client";

import { monthName } from "@/lib/chat/notes";
import { sourceMark } from "@/lib/frame/client";
import { useLocale, useT } from "@/lib/i18n/client";
import { placeParts } from "@/lib/profile-rows";
import { estimateBudget, formatRange, peopleOf } from "@/lib/trip/budget";
import { eventsSearchUrl, flightsSearchUrl, staysSearchUrl } from "@/lib/trip/display/links";
import type { Trip } from "@/lib/trip/schema";
import { PlacePhoto } from "../PlacePhoto";

/** A visão geral da viagem: onde ficar, como chegar, clima, orçamento e o guia prático. */
export function Overview({ trip }: { trip: Trip }) {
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
              <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-photo-veil/85 via-photo-veil/70 via-60% to-transparent px-3 pb-2 pt-5 text-xs font-medium text-photo-text">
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
