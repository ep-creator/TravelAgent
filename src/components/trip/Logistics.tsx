import { flightFacts, sourceMark } from "@/lib/frame/client";
import type { Leg } from "@/lib/frame/schema";
import type { Source } from "@/lib/sources/serpapi";
import { formatRange } from "@/lib/trip/budget";
import { chosenOf, formatDuration } from "@/lib/trip/dayview";
import { staysSearchUrl } from "@/lib/trip/links";
import type { Range, Trip } from "@/lib/trip/schema";
import { PlacePhoto } from "../PlacePhoto";

const MODE: Record<Leg["mode"], string> = { flight: "Avião", train: "Trem", bus: "Ônibus", car: "Carro", ferry: "Balsa" };
const FLIGHT_LABEL = { cheapest: "O mais barato", best: "O melhor" } as const;
const linkCls = "underline underline-offset-4 hover:text-ink print:hidden";

/** Um valor com a origem logo depois: "Google" (com a data, quando há) ou "estimativa". */
function Price({ range, currency, source, fetchedAt, suffix }: { range: Range; currency: string; source: Source; fetchedAt?: string; suffix?: string }) {
  return (
    <span>
      <span className="whitespace-nowrap tabular-nums text-ink">{formatRange(range, currency)}</span>
      {suffix && <span className="text-muted"> {suffix}</span>}{" "}
      <span className="whitespace-nowrap text-[11px] uppercase tracking-wide text-muted">{sourceMark(source, fetchedAt)}</span>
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

/** Voo, trechos, hospedagem e carro do esqueleto aprovado. Viagens sem esqueleto não têm esta seção. */
export function Logistics({ trip }: { trip: Trip }) {
  const frame = trip.frame;
  if (!frame) return null;
  const cur = frame.currency;
  const fl = frame.flights;
  const flight = fl.options[fl.chosen] ?? fl.options[0];
  const facts = flight ? flightFacts(flight) : undefined;
  const people = Math.max(1, frame.people.adults + frame.people.children);
  const perPerson = (r: Range): Range => ({ low: Math.round(r.low / people), high: Math.round(r.high / people) });
  const adults = frame.people.adults || undefined;

  return (
    <div className="max-w-[720px]">
      <h2 className="font-serif text-[34px] leading-tight">Logística</h2>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        O esqueleto que vocês aprovaram na conversa: como chegar, como ir de uma base a outra e onde dormir. Cada valor diz de onde veio.
      </p>

      <div className="mt-6 flex flex-col gap-7">
        <Block title="Voo">
          {flight && facts ? (
            <div className="flex flex-col gap-1 text-[15px]">
              <p>
                <span className="font-semibold">{FLIGHT_LABEL[flight.label]}</span>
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
                    ~{formatRange(perPerson(flight.price), cur)} por pessoa ·
                  </span>
                )}
                <Price range={flight.price} currency={cur} source={flight.source} fetchedAt={fl.fetchedAt} suffix="ida e volta, todos" />
                {(flight.link ?? fl.searchUrl) && (
                  <>
                    {" · "}
                    <a href={flight.link ?? fl.searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                      Ver voo
                    </a>
                  </>
                )}
              </p>
              {fl.typicalRange && (
                <p className="text-xs tabular-nums text-muted">
                  Faixa típica no Google: {formatRange(fl.typicalRange, cur)}
                  {people > 1 ? ` (~${formatRange(perPerson(fl.typicalRange), cur)}/pessoa)` : ""}
                </p>
              )}
              {fl.note && <p className="text-xs text-muted">{fl.note}</p>}
            </div>
          ) : (
            <p className="text-[15px] text-ink-2">
              {fl.note ?? "A busca não trouxe opções de voo."}{" "}
              {fl.searchUrl && (
                <a href={fl.searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                  Ver no Google Voos
                </a>
              )}
            </p>
          )}
        </Block>

        <Block title="Trechos">
          <ol className="flex flex-col">
            {frame.legs.map((l, i) => (
              <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-2.5 text-[15px] last:border-b-0">
                <span>
                  {l.from} <span className="text-muted" aria-hidden="true">→</span>
                  <span className="sr-only">para</span> {l.to}
                </span>
                <span className="text-sm text-muted">
                  {MODE[l.mode]}
                  {l.durationMin ? ` · ${formatDuration(l.durationMin)}` : ""}
                </span>
                <span className="col-span-2 text-sm">
                  {l.costPerPerson ? (
                    <Price range={l.costPerPerson} currency={cur} source={l.source} suffix="por pessoa" />
                  ) : l.mode === "flight" ? (
                    <span className="text-muted">No voo acima</span>
                  ) : (
                    <span className="text-muted">Sem custo estimado</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </Block>

        <Block title="Hospedagem">
          <ul className="flex flex-col gap-4">
            {frame.bases.map((b) => {
              const { area, stay } = chosenOf(b);
              const searchUrl = staysSearchUrl({
                city: area ? `${area.name}, ${b.name}` : b.name,
                startDate: frame.dates.example ? undefined : frame.dates.start,
                endDate: frame.dates.example ? undefined : frame.dates.end,
                adults,
              });
              return (
                <li key={b.id} className="flex items-start gap-3.5 text-[15px]">
                  <PlacePhoto src={stay?.image} alt={stay?.name ?? b.name} className="h-20 w-24 flex-none rounded-xl bg-soft object-cover sm:h-24 sm:w-28" />
                  <div className="min-w-0">
                    <p className="font-serif text-[21px] leading-snug">
                      {b.name} <span className="font-sans text-sm text-muted">({b.nights} {b.nights === 1 ? "noite" : "noites"})</span>
                    </p>
                    {area && <p className="text-ink-2">Bairro: {area.name}</p>}
                    <p>{stay ? stay.name : <span className="text-ink-2">Hotel ainda não escolhido</span>}</p>
                    {stay?.why && <p className="mt-0.5 text-sm leading-snug text-ink-2">{stay.why}</p>}
                    <p className="mt-0.5 text-sm">
                      {stay?.nightly ? (
                        <Price range={stay.nightly} currency={cur} source={stay.source} suffix="a diária" />
                      ) : (
                        <Price range={frame.estimates.nightly} currency={cur} source="estimate" suffix="a diária" />
                      )}
                      {" · "}
                      <a href={stay?.link ?? searchUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                        {stay?.link ? "Ver hotel" : "Ver hospedagens"}
                      </a>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Block>

        <Block title="Carro">
          <ul className="flex flex-col gap-1.5 text-[15px]">
            {frame.bases.map((b) => {
              const c = frame.car.perBase[b.id];
              return (
                <li key={b.id} className="text-ink-2">
                  <span className="text-ink">{b.name}:</span> {c?.use ? "com carro" : "sem carro"}
                  {c?.use && (
                    <>
                      {" · "}
                      <Price range={frame.estimates.carPerDay} currency={cur} source="estimate" suffix="por dia" />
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
