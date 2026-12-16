import type { TripFrame } from "@/lib/frame/schema";
import { useT } from "@/lib/i18n/client";
import { formatDuration } from "@/lib/i18n/format";
import { Price } from "../../trip/logistics/Price";
import { CardSection } from "./CardSection";

/** A rota do esqueleto: as cidades em sequência, com as noites, e cada trecho entre elas. */
export function RouteSection({ frame }: { frame: TripFrame }) {
  const tx = useT().frame;
  return (
    <CardSection title={tx.route}>
      <p className="font-serif text-[19px] leading-snug wrap-anywhere">
        {frame.legs[0]?.from ?? frame.iata.from}
        {frame.bases.map((b) => (
          <span key={b.id}>
            {" "}
            <span className="mx-0.5 text-muted" aria-hidden="true">
              →
            </span>{" "}
            <span className="inline-block max-w-full">
              {b.name} <span className="whitespace-nowrap font-sans text-sm text-muted">({tx.nights(b.nights)})</span>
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
            <span className="min-w-0 text-ink wrap-anywhere">
              {l.from} → {l.to}
            </span>
            <span className="text-muted">
              {tx.mode[l.mode]}
              {l.durationMin ? ` · ${formatDuration(l.durationMin, { estimate: l.source !== "google" })}` : ""}
            </span>
            {l.costPerPerson ? (
              <Price range={l.costPerPerson} currency={frame.currency} source={l.source} suffix={tx.perPerson} />
            ) : l.mode === "flight" ? (
              <span className="text-muted">{tx.inFlightBelow}</span>
            ) : null}
          </li>
        ))}
      </ol>
    </CardSection>
  );
}
