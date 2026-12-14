import { airportLabels, flightFacts } from "@/lib/frame/client";
import type { TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatDuration } from "@/lib/i18n/format";
import { formatRange } from "@/lib/trip/budget";
import { perPerson, type Range } from "@/lib/trip/range";
import { Block, linkCls } from "./Block";
import { chooseCls, type RunOp } from "./LodgingControls";
import { Price } from "./Price";

/** O voo escolhido e, para quem edita, as outras opções; sem opção, diz que a busca não trouxe. */
export function FlightBlock({ frame, editable, locked, run }: { frame: TripFrame; editable: boolean; locked: boolean; run: RunOp }) {
  const locale = useLocale();
  const t = useT();
  const tx = t.logistics;
  const tf = t.frame;
  const fl = frame.flights;
  const chosen = fl.options[fl.chosen] ? fl.chosen : 0;
  const flight = fl.options[chosen];
  if (!flight) {
    return (
      <Block title={tf.flight}>
        <p className="text-[15px] text-ink-2">
          {fl.note ?? tf.noFlights}{" "}
          {fl.searchUrl && (
            <a href={fl.searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
              {tf.googleFlights}
            </a>
          )}
        </p>
      </Block>
    );
  }
  const facts = flightFacts(flight, locale);
  const airports = airportLabels(frame);
  const people = frame.people.adults + frame.people.children;
  const fmt = (r: Range) => formatRange(r, frame.currency, locale);
  return (
    <Block title={tf.flight}>
      <div className="flex flex-col gap-1 text-[15px]">
        <p className="wrap-anywhere">
          <span className="font-semibold">{tx.flightLabel[flight.label]}</span>
          <span className="text-ink-2">
            {" "}
            · {airports.from} ⇄ {airports.to}
            {!facts.estimate && ` · ${facts.airlines}`}
          </span>
        </p>
        <p className="text-sm text-muted">{facts.estimate ? facts.text : `${facts.stops} · ${formatDuration(facts.durationMin)}`}</p>
        <p className="text-sm">
          {people > 1 && (
            <span className="mr-1.5 font-medium tabular-nums text-ink">
              ~{fmt(perPerson(flight.price, people))} {tf.perPerson} ·
            </span>
          )}
          <Price range={flight.price} currency={frame.currency} source={flight.source} fetchedAt={fl.fetchedAt} suffix={tf.roundTripAll} />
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
            {tf.typicalRange} {fmt(fl.typicalRange)}
            {people > 1 ? ` (~${fmt(perPerson(fl.typicalRange, people))}/${tf.personShort})` : ""}
          </p>
        )}
        {fl.note && <p className="text-xs text-muted">{fl.note}</p>}
        {editable && fl.options.length > 1 && <OtherFlights frame={frame} chosen={chosen} locked={locked} run={run} />}
      </div>
    </Block>
  );
}

/** As opções de voo que não estão escolhidas, cada uma com o botão de escolher. */
function OtherFlights({ frame, chosen, locked, run }: { frame: TripFrame; chosen: number; locked: boolean; run: RunOp }) {
  const locale = useLocale();
  const t = useT();
  const tx = t.logistics;
  return (
    <div className="mt-2 print:hidden">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{tx.flightChoose}</p>
      <ul className="flex flex-col">
        {frame.flights.options.map((o, i) => {
          if (i === chosen) return null;
          const f = flightFacts(o, locale);
          return (
            <li key={`${o.label}-${i}`} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm last:border-b-0">
              <span className="min-w-0">
                <span className="font-semibold">{tx.flightLabel[o.label]}</span>
                <span className="text-ink-2"> · {f.estimate ? f.text : `${f.airlines} · ${f.stops} · ${formatDuration(f.durationMin)}`}</span>
                <span className="block">
                  <Price range={o.price} currency={frame.currency} source={o.source} fetchedAt={frame.flights.fetchedAt} suffix={t.frame.roundTripAll} />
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
  );
}
