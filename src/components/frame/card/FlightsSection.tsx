import { airportLabels, flightFacts, flightLink, frameMessagesFor } from "@/lib/frame/client";
import type { TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatDuration } from "@/lib/i18n/format";
import { formatRange } from "@/lib/trip/budget";
import { perPerson, type Range } from "@/lib/trip/range";
import { Price } from "../../trip/logistics/Price";
import { CardLink } from "./CardLink";
import { CardSection } from "./CardSection";
import { Choice } from "./Choice";

/** O voo do esqueleto: a faixa típica, até duas opções e qual está escolhida; sem opção, diz que a busca não trouxe. */
export function FlightsSection({ frame, active, onSend }: { frame: TripFrame; active: boolean; onSend: (text: string) => void }) {
  const locale = useLocale();
  const tx = useT().frame;
  const fl = frame.flights;
  const airports = airportLabels(frame);
  const people = frame.people.adults + frame.people.children;
  const fmt = (r: Range) => formatRange(r, frame.currency, locale);
  return (
    <CardSection title={tx.flight}>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted">
        <span className="min-w-0 wrap-anywhere">
          {airports.from} ⇄ {airports.to}
        </span>
        {fl.level && <span className="rounded-full border border-line-strong px-2 py-0.5 text-[12px] text-ink-2">{tx.level[fl.level]}</span>}
        {fl.typicalRange && (
          <span className="text-xs tabular-nums">
            {tx.typicalRange} {fmt(fl.typicalRange)}
            {people > 1 ? ` (~${fmt(perPerson(fl.typicalRange, people))}/${tx.personShort})` : ""}
          </span>
        )}
      </div>
      {fl.options.length === 0 ? (
        <p className="text-sm text-ink-2">
          {fl.note ?? tx.noFlights}
          {fl.searchUrl && (
            <>
              {" "}
              <CardLink href={fl.searchUrl}>{tx.googleFlights}</CardLink>
            </>
          )}
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-2.5">
            {fl.options.slice(0, 2).map((o, i) => {
              const facts = flightFacts(o, locale);
              return (
                <li key={o.label} className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p>
                      <span className="font-semibold">{tx.flightLabel[o.label]}</span>
                      {!facts.estimate && <span className="text-ink-2"> · {facts.airlines}</span>}
                    </p>
                    <p className="text-muted">{facts.estimate ? facts.text : `${facts.stops} · ${formatDuration(facts.durationMin)}`}</p>
                    <p className="mt-0.5">
                      {people > 1 && (
                        <span className="mr-1.5 font-medium tabular-nums text-ink">
                          ~{fmt(perPerson(o.price, people))} {tx.perPerson} ·
                        </span>
                      )}
                      <Price range={o.price} currency={frame.currency} source={o.source} fetchedAt={fl.fetchedAt} suffix={tx.roundTripAll} />
                      {flightLink(o, fl) && (
                        <>
                          {" · "}
                          <CardLink href={flightLink(o, fl)}>{tx.seeFlight}</CardLink>
                        </>
                      )}
                    </p>
                  </div>
                  <Choice
                    chosen={i === (fl.options[fl.chosen] ? fl.chosen : 0)}
                    chosenLabel={tx.chosen}
                    label={tx.choose}
                    active={active}
                    onChoose={() => onSend(frameMessagesFor(locale).chooseFlight(o.label))}
                  />
                </li>
              );
            })}
          </ul>
          {fl.note && <p className="mt-2 text-xs text-muted">{fl.note}</p>}
        </>
      )}
    </CardSection>
  );
}
