"use client";

import { useId, useMemo, useState } from "react";
import { flightFacts } from "@/lib/frame/client";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatRange } from "@/lib/trip/budget";
import { checkTrip, type Finding } from "@/lib/trip/checks";
import { chosenOf, formatDuration } from "@/lib/trip/dayview";
import type { TripOp } from "@/lib/trip/engine/ops";
import { staysSearchUrl } from "@/lib/trip/links";
import { nightLimits, nightShifts, nightShiftsText } from "@/lib/trip/night-limits";
import { parkingStateOf } from "@/lib/trip/parking";
import type { Range, Trip } from "@/lib/trip/schema";
import { effectiveRules, ruleText } from "@/lib/trip/traveler-rules";
import { PlacePhoto } from "../PlacePhoto";
import { chooseCls, LodgingControls, ParkingBadge, type DoneMsg, type RunOp } from "./logistics/LodgingControls";
import { Price } from "./logistics/Price";

const linkCls = "underline underline-offset-4 hover:text-ink print:hidden";
const stepCls =
  "btn-press grid h-8 w-8 flex-none place-items-center rounded-full border border-line-strong text-base leading-none text-ink hover:border-ink hover:bg-soft disabled:opacity-40 disabled:hover:border-line-strong disabled:hover:bg-transparent";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line pt-5">
      <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** Ponto discreto da severidade: só a alta usa a cor de aviso; o texto vai para leitor de tela. */
const SEVERITY_DOT: Record<Finding["severity"], string> = { high: "bg-warn", medium: "bg-ink-2", low: "bg-line-strong" };

/**
 * Voo, trechos, hospedagem e carro do esqueleto aprovado. Viagens sem esqueleto não têm esta seção.
 * `onEdit` liga os controles (regras, hotel, bairro, carro, noites, voo); sem ele (ou em `readOnly`, e na impressão)
 * tudo é só leitura. Cada controle manda uma operação do motor com o aviso a mostrar ao terminar; `long` marca as
 * demoradas (busca ou dias gerados pela IA). `onEdit` pode devolver se salvou: com `false` o texto digitado fica no campo.
 * `busy`: outra escrita da viagem está em andamento; os controles ficam desligados até ela acabar.
 * `review`: o bloco da revisão do viajante experiente (só para quem edita), acima dos alertas da checagem.
 * `reviewCounts`: pontos abertos da revisão por base; o selo ao lado da base chama `onOpenReview` (abre o cartão na conversa).
 */
export function Logistics({
  trip,
  onEdit,
  readOnly = false,
  busy = false,
  review,
  reviewCounts,
  onOpenReview,
}: {
  trip: Trip;
  onEdit?: (op: TripOp, done: DoneMsg, opts?: { long?: boolean }) => void | Promise<boolean>;
  readOnly?: boolean;
  busy?: boolean;
  review?: React.ReactNode;
  reviewCounts?: ReadonlyMap<string, number>;
  onOpenReview?: (baseId: string) => void;
}) {
  const locale = useLocale();
  const t = useT();
  const tx = t.logistics;
  const tf = t.frame;
  const tr = t.rules;
  const tfa = t.facts;
  const tc = t.checks;
  const frame = trip.frame;
  // puro e sem rede: roda a cada mudança da viagem, no idioma da tela
  const findings = useMemo(() => checkTrip(trip, locale), [trip, locale]);
  const rules = useMemo(() => effectiveRules(trip.profile, frame), [trip.profile, frame]);
  const [draft, setDraft] = useState("");
  // o controle cuja operação está rodando (mostra "trabalhando" ao lado dele); qualquer um trava os outros
  const [pending, setPending] = useState<string | null>(null);
  const inputId = useId();
  if (!frame) return null;
  const editable = !readOnly && !!onEdit;
  // fatos (passaporte, saúde…): só para quem edita; nunca na leitura, no link compartilhado nem na impressão
  const facts = editable ? (trip.profile.facts ?? []) : [];
  const unmetBases = new Set(findings.filter((f) => (f.check === "parking" || f.check === "breakfast") && f.baseId).map((f) => f.baseId));

  const locked = pending !== null || busy;
  const run: RunOp = async (op, done, opts) => {
    if (!onEdit || locked) return false;
    setPending(opts?.key ?? op.kind);
    try {
      return (await onEdit(op, done, opts?.long ? { long: true } : undefined)) !== false;
    } finally {
      setPending(null);
    }
  };
  const addRule = async () => {
    const text = draft.trim();
    if (!text) return;
    if (await run({ kind: "addRule", rule: { kind: "free", text } }, tr.added)) setDraft("");
  };
  const canDrive = trip.profile.driving !== "no";
  const cur = frame.currency;
  const fl = frame.flights;
  const chosenFlight = fl.options[fl.chosen] ? fl.chosen : 0;
  const flight = fl.options[chosenFlight];
  const flightInfo = flight ? flightFacts(flight, locale) : undefined;
  const people = Math.max(1, frame.people.adults + frame.people.children);
  const perPerson = (r: Range): Range => ({ low: Math.round(r.low / people), high: Math.round(r.high / people) });
  const adults = frame.people.adults || undefined;

  return (
    <div className="max-w-[720px]">
      <h2 className="font-serif text-[34px] leading-tight">{tx.title}</h2>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        {tx.intro}
      </p>

      <div className="mt-6 flex flex-col gap-7">
        {!readOnly && review}
        {findings.length > 0 && (
          <Block title={tc.title}>
            <ul className="flex flex-col gap-2 text-[15px]">
              {findings.map((f) => {
                // a base já vem na mensagem; o dia, não sempre
                const where = f.day !== undefined ? tc.day(f.day) : undefined;
                return (
                  <li key={f.id} className="flex items-baseline gap-2.5 leading-snug">
                    <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none translate-y-[-2px] rounded-full ${SEVERITY_DOT[f.severity]}`} />
                    <span className="min-w-0 text-ink-2">
                      <span className="sr-only">{tc.severity[f.severity]}: </span>
                      {where && <span className="mr-1.5 text-sm font-medium text-ink">{where}</span>}
                      {f.message}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Block>
        )}

        {(rules.length > 0 || editable) && (
          <Block title={tr.title}>
            {rules.length > 0 ? (
              <ul className="flex flex-col text-[15px]">
                {rules.map((r) => (
                  <li key={r.id} className="flex min-h-10 items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
                    <span className="min-w-0 leading-snug">
                      <span className="text-ink">{ruleText(r, locale)}</span>
                      {r.auto && <em className="ml-1.5 text-xs text-muted">{tr.auto}</em>}
                    </span>
                    {editable && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => void run({ kind: "removeRule", id: r.id }, tr.removed)}
                        aria-label={`${tr.remove}: ${ruleText(r, locale)}`}
                        className="btn-press min-h-9 flex-none rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50 print:hidden"
                      >
                        {tr.remove}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[15px] text-muted">{tr.empty}</p>
            )}
            {editable && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void addRule();
                }}
                className="mt-3 flex flex-wrap items-center gap-2 print:hidden"
              >
                <label htmlFor={inputId} className="sr-only">
                  {tr.label}
                </label>
                <input
                  id={inputId}
                  aria-describedby={`${inputId}-hint`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={200}
                  placeholder={tr.placeholder}
                  className="min-h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface px-4 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                />
                <button
                  type="submit"
                  disabled={locked || !draft.trim()}
                  className="btn-press min-h-10 flex-none rounded-full bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-50"
                >
                  {tr.add}
                </button>
                <p id={`${inputId}-hint`} className="basis-full px-1 text-xs text-muted">
                  {tr.hint}
                </p>
              </form>
            )}
            {facts.length > 0 && (
              <div className="mt-5 print:hidden">
                <h4 className="mb-1 text-sm font-medium text-ink-2">{tfa.title}</h4>
                <ul className="flex flex-col text-[15px]">
                  {facts.map((f) => (
                    <li key={f.id} className="flex min-h-10 items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
                      <span className="min-w-0 leading-snug text-ink">{f.text}</span>
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => void run({ kind: "removeFact", id: f.id }, tfa.removed, { key: `fact-${f.id}` })}
                        aria-label={`${tfa.remove}: ${f.text}`}
                        className="btn-press min-h-9 flex-none rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-50"
                      >
                        {tfa.remove}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Block>
        )}

        <Block title={tf.flight}>
          {flight && flightInfo ? (
            <div className="flex flex-col gap-1 text-[15px]">
              <p>
                <span className="font-semibold">{tx.flightLabel[flight.label]}</span>
                <span className="text-ink-2">
                  {" "}
                  · {frame.iata.from} ⇄ {frame.iata.to}
                  {!flightInfo.estimate && ` · ${flightInfo.airlines}`}
                </span>
              </p>
              <p className="text-sm text-muted">{flightInfo.estimate ? flightInfo.text : `${flightInfo.stops} · ${formatDuration(flightInfo.durationMin)}`}</p>
              <p className="text-sm">
                {people > 1 && (
                  <span className="mr-1.5 font-medium tabular-nums text-ink">
                    ~{formatRange(perPerson(flight.price), cur, locale)} {tf.perPerson} ·
                  </span>
                )}
                <Price range={flight.price} currency={cur} source={flight.source} fetchedAt={fl.fetchedAt} suffix={tf.roundTripAll} />
                {(flight.link ?? fl.searchUrl) && (
                  <>
                    {" · "}
                    <a href={flight.link ?? fl.searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                      {tx.seeFlight}
                    </a>
                  </>
                )}
              </p>
              {fl.typicalRange && (
                <p className="text-xs tabular-nums text-muted">
                  {tf.typicalRange} {formatRange(fl.typicalRange, cur, locale)}
                  {people > 1 ? ` (~${formatRange(perPerson(fl.typicalRange), cur, locale)}/${tf.personShort})` : ""}
                </p>
              )}
              {fl.note && <p className="text-xs text-muted">{fl.note}</p>}
              {editable && fl.options.length > 1 && (
                <div className="mt-2 print:hidden">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{tx.flightChoose}</p>
                  <ul className="flex flex-col">
                    {fl.options.map((o, i) => {
                      if (i === chosenFlight) return null;
                      const f = flightFacts(o, locale);
                      return (
                        <li key={`${o.label}-${i}`} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm last:border-b-0">
                          <span className="min-w-0">
                            <span className="font-semibold">{tx.flightLabel[o.label]}</span>
                            <span className="text-ink-2"> · {f.estimate ? f.text : `${f.airlines} · ${f.stops} · ${formatDuration(f.durationMin)}`}</span>
                            <span className="block">
                              <Price range={o.price} currency={cur} source={o.source} fetchedAt={fl.fetchedAt} suffix={tf.roundTripAll} />
                            </span>
                          </span>
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => void run({ kind: "setFlight", option: i }, tx.done.flight)}
                            aria-label={`${tx.choose}: ${tx.flightLabel[o.label]}`}
                            className={chooseCls}
                          >
                            {tx.choose}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[15px] text-ink-2">
              {fl.note ?? tf.noFlights}{" "}
              {fl.searchUrl && (
                <a href={fl.searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                  {tf.googleFlights}
                </a>
              )}
            </p>
          )}
        </Block>

        <Block title={tf.lines.legs}>
          <ol className="flex flex-col">
            {frame.legs.map((l, i) => (
              <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-2.5 text-[15px] last:border-b-0">
                <span>
                  {l.from} <span className="text-muted" aria-hidden="true">→</span>
                  <span className="sr-only">{tx.to}</span> {l.to}
                </span>
                <span className="text-sm text-muted">
                  {tx.mode[l.mode]}
                  {l.durationMin ? ` · ${formatDuration(l.durationMin)}` : ""}
                </span>
                <span className="col-span-2 text-sm">
                  {l.costPerPerson ? (
                    <Price range={l.costPerPerson} currency={cur} source={l.source} suffix={tf.perPerson} />
                  ) : l.mode === "flight" ? (
                    <span className="text-muted">{tx.inFlightAbove}</span>
                  ) : (
                    <span className="text-muted">{tx.noCost}</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </Block>

        <Block title={tf.lodging}>
          <ul className="flex flex-col gap-4">
            {frame.bases.map((b) => {
              const { area, stay } = chosenOf(b);
              const withCar = frame.car.perBase[b.id]?.use ?? false;
              const parking = withCar && stay ? (parkingStateOf(stay) ?? "unknown") : undefined;
              const limits = nightLimits(frame.bases, b.id);
              const nightsKey = `nights:${b.id}`;
              const reviewN = reviewCounts?.get(b.id);
              const setNights = (nights: number) =>
                void run(
                  { kind: "setNights", base: b.id, nights },
                  // o aviso diz também de qual base saiu (ou para qual foi) a noite
                  (next) => tx.done.nights(b.name, tf.nights(nights), nightShiftsText(nightShifts(frame.bases, next.frame?.bases ?? [], b.id))),
                  { long: true, key: nightsKey },
                );
              const searchUrl = staysSearchUrl(
                {
                city: area ? `${area.name}, ${b.name}` : b.name,
                startDate: frame.dates.example ? undefined : frame.dates.start,
                endDate: frame.dates.example ? undefined : frame.dates.end,
                adults,
                },
                locale,
              );
              return (
                <li key={b.id} className="flex items-start gap-3.5 text-[15px]">
                  <PlacePhoto src={stay?.image} alt={stay?.name ?? b.name} className="h-20 w-24 flex-none rounded-xl bg-soft object-cover sm:h-24 sm:w-28" />
                  <div className="min-w-0 flex-1">
                    <p className="font-serif text-[21px] leading-snug">
                      {b.name} <span className="font-sans text-sm text-muted">({tf.nights(b.nights)})</span>
                      {!readOnly && !!reviewN && onOpenReview && (
                        <button
                          type="button"
                          onClick={() => onOpenReview(b.id)}
                          aria-label={t.review.baseCount(reviewN)}
                          title={t.review.baseCount(reviewN)}
                          className="btn-press ml-2 inline-flex min-h-8 translate-y-[-2px] items-center gap-1.5 rounded-full border border-line-strong px-2.5 align-middle font-sans text-xs font-semibold text-ink hover:border-ink hover:bg-soft print:hidden"
                        >
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
                          <span aria-hidden="true">{reviewN}</span>
                        </button>
                      )}
                    </p>
                    {editable && (limits.less || limits.more) && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 print:hidden">
                        <span className="text-sm text-muted">{tx.nights}</span>
                        <button type="button" disabled={locked || !limits.less} onClick={() => setNights(b.nights - 1)} aria-label={tx.fewerNights(b.name)} title={tx.nightsHint} className={stepCls}>
                          −
                        </button>
                        <span className="min-w-5 text-center text-sm tabular-nums">{b.nights}</span>
                        <button type="button" disabled={locked || !limits.more} onClick={() => setNights(b.nights + 1)} aria-label={tx.moreNights(b.name)} title={tx.nightsHint} className={stepCls}>
                          +
                        </button>
                        {pending === nightsKey && <span className="text-xs text-muted">{tx.working}</span>}
                      </div>
                    )}
                    {area && <p className="text-ink-2">{tx.neighborhood(area.name)}</p>}
                    <p>
                      {stay ? stay.name : <span className="text-ink-2">{tx.noHotel}</span>}
                      {parking && <ParkingBadge state={parking} />}
                      {unmetBases.has(b.id) && (
                        <span className="ml-2 inline-block rounded-full border border-warn/40 px-2 py-px align-[1px] text-[11px] font-medium text-warn">{tr.unmet}</span>
                      )}
                    </p>
                    {stay?.why && <p className="mt-0.5 text-sm leading-snug text-ink-2">{stay.why}</p>}
                    <p className="mt-0.5 text-sm">
                      {stay?.nightly ? (
                        <Price range={stay.nightly} currency={cur} source={stay.source} suffix={tf.perNight} />
                      ) : (
                        <Price range={frame.estimates.nightly} currency={cur} source="estimate" suffix={tf.perNight} />
                      )}
                      {" · "}
                      <a href={stay?.link ?? searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                        {stay?.link ? tx.seeHotel : tx.seeStays}
                      </a>
                    </p>
                    {editable && <LodgingControls tripId={trip.id} base={b} currency={cur} withCar={withCar} locked={locked} pending={pending} run={run} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </Block>

        <Block title={tf.car}>
          <ul className="flex flex-col gap-1.5 text-[15px]">
            {frame.bases.map((b) => {
              const c = frame.car.perBase[b.id];
              const use = c?.use ?? false;
              return (
                <li key={b.id} className="flex items-start justify-between gap-3 text-ink-2">
                  <span className="min-w-0">
                    <span className="text-ink">{b.name}:</span> {use ? tf.withCar : tf.noCar}
                    {use && (
                      <>
                        {" · "}
                        <Price range={frame.estimates.carPerDay} currency={cur} source="estimate" suffix={tx.perDay} />
                      </>
                    )}
                    {c?.why ? <span className="text-muted"> · {c.why}</span> : null}
                  </span>
                  {editable && canDrive && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={use}
                      aria-label={tx.car(b.name)}
                      disabled={locked}
                      onClick={() => void run({ kind: "setCar", base: b.id, use: !use }, use ? tx.done.carOff(b.name) : tx.done.carOn(b.name))}
                      className={`btn-press relative h-6 w-10 flex-none rounded-full transition-colors disabled:opacity-50 print:hidden ${use ? "bg-ink" : "bg-line-strong"}`}
                    >
                      <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-bg shadow-sm transition-[left] ${use ? "left-[18px]" : "left-0.5"}`} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </Block>
      </div>
    </div>
  );
}
