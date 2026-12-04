"use client";

import { useId, useState } from "react";
import { frameBudget, frameDays } from "@/lib/frame/budget";
import { flightFacts, flightLink, frameMessagesFor, sourceMark } from "@/lib/frame/client";
import { useLocale, useT } from "@/lib/i18n/client";
import { numberFmt, ratingFmt } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { areaPeek, keepsPeek, stayPeek, type FramePeek } from "@/lib/frame/map";
import type { Base, TripFrame } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import type { Source } from "@/lib/sources/serpapi";
import { formatRange } from "@/lib/trip/budget";
import type { Range } from "@/lib/trip/schema";
import { PlacePhoto } from "../PlacePhoto";

type Props = {
  frame: TripFrame;
  profile: TravelerProfile;
  /** só o esqueleto mais recente fica aberto e com botões; os anteriores ficam recolhidos */
  active: boolean;
  onSend: (text: string) => void;
  /** o mapa espia o bairro ou hotel sob o mouse (ou o foco do teclado); null volta às bases */
  onPeek: (point: FramePeek | null) => void;
};


function duration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

function day(iso: string, locale: Locale): string {
  const [y, mo, d] = iso.split("-");
  if (!(y && mo && d)) return iso;
  return locale === "en" ? `${mo}/${d}` : `${d}/${mo}`;
}

/** Um valor com a marca da origem logo depois, discreta. */
function Price({ range, currency, source, fetchedAt, suffix }: { range: Range; currency: string; source: Source; fetchedAt?: string; suffix?: string }) {
  const locale = useLocale();
  return (
    <span>
      <span className="whitespace-nowrap tabular-nums text-ink">{formatRange(range, currency, locale)}</span>
      {suffix && <span className="text-muted"> {suffix}</span>}{" "}
      <span className="whitespace-nowrap text-[11px] uppercase tracking-wide text-muted">{sourceMark(source, fetchedAt, locale)}</span>
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line pt-4">
      <h4 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{title}</h4>
      {children}
    </section>
  );
}

const linkCls = "underline decoration-line-strong underline-offset-4 hover:decoration-ink";
const chooseCls = "btn-press min-h-9 flex-none rounded-full border border-line-strong px-3.5 text-[13px] font-semibold hover:border-ink hover:bg-soft";
const chosenCls = "flex-none rounded-full bg-soft px-3 py-1 text-[12px] text-ink-2";

export function FrameCard({ frame, profile, active, onSend, onPeek }: Props) {
  const titleId = useId();
  const tabsId = useId();
  const [tab, setTab] = useState(0);
  const locale = useLocale();
  const tx = useT().frame;
  const frameMessages = frameMessagesFor(locale);
  const num = numberFmt(locale);
  const rating = ratingFmt(locale);
  const fmt = (r: Range) => formatRange(r, cur, locale);
  const budget = frameBudget(frame, profile);
  const cur = frame.currency;
  const people = frame.people.adults + frame.people.children;
  const days = frameDays(frame);
  const baseIdx = Math.min(tab, frame.bases.length - 1);
  const draft = frame.status === "draft";
  const fl = frame.flights;

  // mouse e foco do teclado espiam igual; o hotel sem coordenadas espia o bairro dele
  const peekProps = (point: FramePeek) => ({
    onMouseEnter: () => onPeek(point),
    onMouseLeave: () => onPeek(null),
    onFocus: () => onPeek(point),
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (!keepsPeek(e.currentTarget.closest("[data-area-block]"), e.relatedTarget)) onPeek(null);
    },
  });

  const header = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 id={titleId} className="font-serif text-[26px] leading-none">
        {tx.title}
      </h3>
      <p className="flex items-center gap-2 text-xs tabular-nums text-muted">
        <span>v{frame.version}</span>
        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${draft ? "border border-line-strong text-ink-2" : "bg-accent text-bg"}`}>
          {draft ? tx.draft : tx.approved}
        </span>
      </p>
    </div>
  );

  const facts = (
    <p className="mt-2 text-sm text-ink-2">
      {tx.dateRange(day(frame.dates.start, locale), day(frame.dates.end, locale))}
      {frame.dates.example && <em className="text-muted"> {tx.exampleDates}</em>} · {tx.days(days)} · {tx.people(people)}
    </p>
  );

  const route = (
    <Section title={tx.route}>
      <p className="font-serif text-[19px] leading-snug">
        {frame.legs[0]?.from ?? frame.iata.from}
        {frame.bases.map((b) => (
          <span key={b.id}>
            {" "}
            <span className="mx-0.5 text-muted" aria-hidden="true">
              →
            </span>{" "}
            <span className="whitespace-nowrap">
              {b.name} <span className="font-sans text-sm text-muted">({tx.nights(b.nights)})</span>
            </span>
          </span>
        ))}
        {frame.legs.length > frame.bases.length && (
          <>
            {" "}
            <span className="mx-0.5 text-muted" aria-hidden="true">
              →
            </span>{" "}
            {frame.legs.at(-1)!.to}
          </>
        )}
      </p>
      <ol className="mt-2.5 flex flex-col gap-1.5 text-sm">
        {frame.legs.map((l, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-ink-2">
            <span className="text-ink">
              {l.from} → {l.to}
            </span>
            <span className="text-muted">
              {tx.mode[l.mode]}
              {l.durationMin ? ` · ${duration(l.durationMin)}` : ""}
            </span>
            {l.costPerPerson ? (
              <Price range={l.costPerPerson} currency={cur} source={l.source} suffix={tx.perPerson} />
            ) : l.mode === "flight" ? (
              <span className="text-muted">{tx.inFlightBelow}</span>
            ) : null}
          </li>
        ))}
      </ol>
    </Section>
  );

  const perPersonRange = (r: Range): Range => ({
    low: Math.round(r.low / Math.max(1, people)),
    high: Math.round(r.high / Math.max(1, people)),
  });

  const flights = (
    <Section title={tx.flight}>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted">
        <span>
          {frame.iata.from} ⇄ {frame.iata.to}
        </span>
        {fl.level && <span className="rounded-full border border-line-strong px-2 py-0.5 text-[12px] text-ink-2">{tx.level[fl.level]}</span>}
        {fl.typicalRange && (
          <span className="text-xs tabular-nums">
            {tx.typicalRange} {fmt(fl.typicalRange)}
            {people > 1 ? ` (~${fmt(perPersonRange(fl.typicalRange))}/${tx.personShort})` : ""}
          </span>
        )}
      </div>
      {fl.options.length === 0 ? (
        <p className="text-sm text-ink-2">
          {fl.note ?? tx.noFlights}
          {fl.searchUrl && (
            <>
              {" "}
              <a href={fl.searchUrl} target="_blank" rel="noreferrer" className={linkCls}>
                {tx.googleFlights}
              </a>
            </>
          )}
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-2.5">
            {fl.options.slice(0, 2).map((o, i) => {
              const chosen = i === (fl.options[fl.chosen] ? fl.chosen : 0);
              const facts = flightFacts(o, locale);
              return (
                <li key={o.label} className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p>
                      <span className="font-semibold">{tx.flightLabel[o.label]}</span>
                      {!facts.estimate && <span className="text-ink-2"> · {facts.airlines}</span>}
                    </p>
                    <p className="text-muted">{facts.estimate ? facts.text : `${facts.stops} · ${duration(facts.durationMin)}`}</p>
                    <p className="mt-0.5">
                      {people > 1 && (
                        <span className="mr-1.5 font-medium tabular-nums text-ink">
                          ~{fmt(perPersonRange(o.price))} {tx.perPerson} ·
                        </span>
                      )}
                      <Price range={o.price} currency={cur} source={o.source} fetchedAt={fl.fetchedAt} suffix={tx.roundTripAll} />
                      {flightLink(o, fl) && (
                        <>
                          {" · "}
                          <a href={flightLink(o, fl)} target="_blank" rel="noreferrer" className={linkCls}>
                            {tx.seeFlight}
                          </a>
                        </>
                      )}
                    </p>
                  </div>
                  {chosen ? (
                    <span className={chosenCls}>{tx.chosen}</span>
                  ) : (
                    active && (
                      <button type="button" className={chooseCls} onClick={() => onSend(frameMessages.chooseFlight(o.label))}>
                        {tx.choose}
                      </button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
          {fl.note && <p className="mt-2 text-xs text-muted">{fl.note}</p>}
        </>
      )}
    </Section>
  );

  const base: Base | undefined = frame.bases[baseIdx];
  const lodging = (
    <Section title={tx.lodging}>
      {frame.bases.length > 1 && (
        <div role="tablist" aria-label={tx.bases} className="mb-3 flex flex-wrap gap-1.5">
          {frame.bases.map((b, i) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              id={`${tabsId}-tab-${i}`}
              aria-selected={i === baseIdx}
              aria-controls={`${tabsId}-panel`}
              onClick={() => setTab(i)}
              className={`btn-press min-h-9 rounded-full px-3.5 text-[13px] ${i === baseIdx ? "bg-ink text-bg" : "border border-line-strong text-ink-2 hover:border-ink"}`}
            >
              {b.name}
            </button>
          ))}
        </div>
      )}
      {base && (
        <div role={frame.bases.length > 1 ? "tabpanel" : undefined} id={`${tabsId}-panel`} aria-labelledby={frame.bases.length > 1 ? `${tabsId}-tab-${baseIdx}` : undefined}>
          {base.areas.length === 0 && <p className="text-sm text-muted">{tx.noAreas(base.name)}</p>}
          <ul className="flex flex-col gap-4">
            {base.areas.map((area, ai) => {
              const areaChosen = ai === base.chosenArea;
              return (
                <li key={area.name} data-area-block className={`rounded-xl px-3.5 py-3 ${areaChosen ? "bg-soft" : "border border-line"}`}>
                  <div className="flex items-start justify-between gap-3" {...peekProps(areaPeek(base, area))}>
                    <div className="min-w-0">
                      <p className="font-serif text-[19px] leading-tight">{area.name}</p>
                      <p className="mt-0.5 text-sm text-ink-2">{area.why}</p>
                    </div>
                    {areaChosen ? (
                      <span className={chosenCls}>{tx.areaChosen}</span>
                    ) : (
                      active && (
                        <button type="button" className={chooseCls} onClick={() => onSend(frameMessages.chooseArea(base, area))}>
                          {tx.stayHere}
                        </button>
                      )
                    )}
                  </div>
                  {area.stays.length > 0 && (
                    <ul className="mt-2.5 flex flex-col gap-2.5 border-t border-line pt-2.5">
                      {area.stays.map((s, si) => {
                        const stayChosen = areaChosen && base.chosenStay === si;
                        return (
                          <li
                            key={`${s.name}-${si}`}
                            className="flex items-start justify-between gap-3 text-sm"
                            {...peekProps(stayPeek(base, area, s))}
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <PlacePhoto src={s.image} alt={s.name} className="h-18 w-22 flex-none rounded-xl bg-soft object-cover" />
                              <div className="min-w-0">
                                <p className="font-semibold">
                                  {s.link ? (
                                    <a href={s.link} target="_blank" rel="noreferrer" className={linkCls}>
                                      {s.name}
                                    </a>
                                  ) : (
                                    s.name
                                  )}
                                  {s.rating !== undefined && (
                                    <span className="ml-1.5 inline-flex items-center gap-0.5 font-normal tabular-nums text-muted">
                                      {rating.format(s.rating)}
                                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="translate-y-[-0.5px]">
                                        <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z" />
                                      </svg>
                                      {s.reviews ? ` (${num.format(s.reviews)})` : ""}
                                    </span>
                                  )}
                                </p>
                                {s.nightly && (
                                  <p>
                                    <Price range={s.nightly} currency={cur} source={s.source} suffix={tx.perNight} />
                                  </p>
                                )}
                                {s.total && (
                                  <p className="text-ink-2">
                                    <Price range={s.total} currency={cur} source={s.source} suffix={tx.inTotal} />
                                  </p>
                                )}
                                {(s.breakfast || s.amenities.length > 0) && (
                                  <p className="mt-0.5 text-[13px] text-muted">
                                    {[s.breakfast ? tx.breakfastIncluded : "", ...s.amenities.slice(0, 4)].filter(Boolean).join(" · ")}
                                  </p>
                                )}
                                {s.why && <p className="mt-1 text-[13px] leading-snug text-ink-2">{s.why}</p>}
                              </div>
                            </div>
                            {stayChosen ? (
                              <span className={chosenCls}>{tx.chosen}</span>
                            ) : (
                              active && (
                                <button type="button" className={chooseCls} onClick={() => onSend(frameMessages.chooseStay(base, area, s))}>
                                  {tx.choose}
                                </button>
                              )
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Section>
  );

  const car = (
    <Section title={tx.car}>
      <ul className="flex flex-col gap-1 text-sm">
        {frame.bases.map((b) => {
          const c = frame.car.perBase[b.id];
          return (
            <li key={b.id} className="text-ink-2">
              <span className="text-ink">{b.name}:</span> {c?.use ? tx.withCar : tx.noCar}
              {c?.why ? <span className="text-muted"> · {c.why}</span> : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );

  const vs = budget.vsBudget;
  const money = (
    <Section title={tx.partialBudget}>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
        {budget.lines.map((l) => (
          <div key={l.key} className="contents">
            <dt className="text-ink-2">{tx.lines[l.key]}</dt>
            <dd className="text-right">
              <Price range={l.range} currency={cur} source={l.source} fetchedAt={l.key === "flights" ? fl.fetchedAt : undefined} />
            </dd>
          </div>
        ))}
        <div className="col-span-2 mt-1 flex items-baseline justify-between gap-4 border-t border-line pt-2">
          <dt className="font-semibold">{tx.total}</dt>
          <dd className="text-right font-serif text-[19px] tabular-nums">{fmt(budget.total)}</dd>
        </div>
        {people > 1 && (
          <div className="col-span-2 flex items-baseline justify-between gap-4 text-xs text-muted">
            <dt>{tx.perPersonEstimated}</dt>
            <dd className="text-right tabular-nums">~{fmt(perPersonRange(budget.total))}</dd>
          </div>
        )}
      </dl>
      {budget.missing?.includes("flights") && <p className="mt-2 text-sm text-muted">{tx.flightMissing}</p>}
      {vs && (
        <p className={`mt-2 text-sm ${vs.status === "over" ? "text-ink" : "text-ink-2"}`}>
          {vs.status === "over"
            ? tx.overBudget(fmt(vs.diff))
            : vs.status === "under"
              ? tx.underBudget(fmt(vs.diff))
              : tx.withinBudget}
        </p>
      )}
    </Section>
  );

  const notes =
    frame.notes.length > 0 ? (
      <ul className="flex flex-col gap-1 border-t border-line pt-4 text-[13px] text-muted">
        {frame.notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    ) : null;

  const actions = active ? (
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4 text-[15px]">
      {draft ? (
        <button type="button" onClick={() => onSend(frameMessages.approve)} className="btn-press btn-lift min-h-11 rounded-full bg-accent px-5 font-semibold text-bg">
          {tx.approve}
        </button>
      ) : (
        <p className="mr-2 text-sm text-ink-2">{tx.approvedNote}</p>
      )}
      <button type="button" onClick={() => onSend(frameMessages.cheaper)} className="btn-press min-h-11 rounded-full border border-line-strong px-4 hover:border-ink hover:bg-soft">
        {frameMessages.cheaper}
      </button>
      {frame.bases.length > 1 && (
        <button type="button" onClick={() => onSend(frameMessages.fewerMoves)} className="btn-press min-h-11 rounded-full border border-line-strong px-4 hover:border-ink hover:bg-soft">
          {frameMessages.fewerMoves}
        </button>
      )}
    </div>
  ) : null;

  const body = (
    <div className="flex flex-col gap-4">
      {route}
      {flights}
      {lodging}
      {car}
      {money}
      {notes}
      {actions}
    </div>
  );

  if (!active) {
    return (
      <details className="rounded-2xl border border-line bg-surface px-5 py-3 text-sm">
        <summary className="min-h-9 cursor-pointer py-1.5 text-muted">
          {tx.previous(frame.version)}
        </summary>
        <div className="pb-2 pt-3">{body}</div>
      </details>
    );
  }

  return (
    <article aria-labelledby={titleId} className="overflow-hidden rounded-2xl border border-line-strong bg-surface">
      <div
        aria-hidden="true"
        className="h-[2px] w-full"
        style={{ background: "linear-gradient(90deg, var(--kyoto-0) 0%, var(--kyoto-25) 25%, var(--kyoto-50) 50%, var(--kyoto-75) 75%, var(--kyoto-100) 100%)" }}
      />
      <div className="px-5 pb-5 pt-5 sm:px-6">
        {header}
        {facts}
        <div className="mt-4">{body}</div>
      </div>
    </article>
  );
}
