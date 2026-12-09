"use client";

import { useId, useMemo, useState } from "react";
import { flightFacts, sourceMark } from "@/lib/frame/client";
import { useLocale, useT } from "@/lib/i18n/client";
import type { Source } from "@/lib/sources/serpapi";
import { formatRange } from "@/lib/trip/budget";
import { checkTrip, type Finding } from "@/lib/trip/checks";
import { chosenOf, formatDuration } from "@/lib/trip/dayview";
import type { TripEdit } from "@/lib/trip/edit";
import { staysSearchUrl } from "@/lib/trip/links";
import type { Range, Trip } from "@/lib/trip/schema";
import { effectiveRules, ruleText } from "@/lib/trip/traveler-rules";
import { PlacePhoto } from "../PlacePhoto";

const linkCls = "underline underline-offset-4 hover:text-ink print:hidden";

/** Um valor com a origem logo depois: "Google" (com a data, quando há) ou "estimativa". */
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
 * `onEdit` liga os controles de "Suas regras"; sem ele (ou em `readOnly`) a lista é só leitura.
 * `onEdit` pode devolver se salvou: com `false` o texto digitado fica no campo.
 * `busy`: outra escrita da viagem está em andamento; os controles ficam desligados até ela acabar.
 */
export function Logistics({
  trip,
  onEdit,
  readOnly = false,
  busy = false,
}: {
  trip: Trip;
  onEdit?: (edit: TripEdit) => void | Promise<boolean>;
  readOnly?: boolean;
  busy?: boolean;
}) {
  const locale = useLocale();
  const t = useT();
  const tx = t.logistics;
  const tf = t.frame;
  const tr = t.rules;
  const tc = t.checks;
  const frame = trip.frame;
  // puro e sem rede: roda a cada mudança da viagem, no idioma da tela
  const findings = useMemo(() => checkTrip(trip, locale), [trip, locale]);
  const rules = useMemo(() => effectiveRules(trip.profile, frame), [trip.profile, frame]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const inputId = useId();
  if (!frame) return null;
  const editable = !readOnly && !!onEdit;
  const unmetBases = new Set(findings.filter((f) => (f.check === "parking" || f.check === "breakfast") && f.baseId).map((f) => f.baseId));

  const locked = saving || busy;
  const run = async (edit: TripEdit) => {
    if (!onEdit || locked) return false;
    setSaving(true);
    try {
      return (await onEdit(edit)) !== false;
    } finally {
      setSaving(false);
    }
  };
  const addRule = async () => {
    const text = draft.trim();
    if (!text) return;
    if (await run({ kind: "addRule", rule: { kind: "free", text } })) setDraft("");
  };
  const cur = frame.currency;
  const fl = frame.flights;
  const flight = fl.options[fl.chosen] ?? fl.options[0];
  const facts = flight ? flightFacts(flight, locale) : undefined;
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
                        onClick={() => void run({ kind: "removeRule", id: r.id })}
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
          </Block>
        )}

        <Block title={tf.flight}>
          {flight && facts ? (
            <div className="flex flex-col gap-1 text-[15px]">
              <p>
                <span className="font-semibold">{tx.flightLabel[flight.label]}</span>
                <span className="text-ink-2">
                  {" "}
                  · {frame.iata.from} ⇄ {frame.iata.to}
                  {!facts.estimate && ` · ${facts.airlines}`}
                </span>
              </p>
              <p className="text-sm text-muted">{facts.estimate ? facts.text : `${facts.stops} · ${formatDuration(facts.durationMin)}`}</p>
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
                  <div className="min-w-0">
                    <p className="font-serif text-[21px] leading-snug">
                      {b.name} <span className="font-sans text-sm text-muted">({tf.nights(b.nights)})</span>
                    </p>
                    {area && <p className="text-ink-2">{tx.neighborhood(area.name)}</p>}
                    <p>
                      {stay ? stay.name : <span className="text-ink-2">{tx.noHotel}</span>}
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
              return (
                <li key={b.id} className="text-ink-2">
                  <span className="text-ink">{b.name}:</span> {c?.use ? tf.withCar : tf.noCar}
                  {c?.use && (
                    <>
                      {" · "}
                      <Price range={frame.estimates.carPerDay} currency={cur} source="estimate" suffix={tx.perDay} />
                    </>
                  )}
                  {c?.why ? <span className="text-muted"> · {c.why}</span> : null}
                </li>
              );
            })}
          </ul>
        </Block>
      </div>
    </div>
  );
}
