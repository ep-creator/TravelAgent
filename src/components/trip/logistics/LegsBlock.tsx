import type { TripFrame } from "@/lib/frame/schema";
import { useT } from "@/lib/i18n/client";
import { formatDuration } from "@/lib/i18n/format";
import { Block } from "./Block";
import { Price } from "./Price";

/** Os trechos entre as bases: de onde, para onde, como, quanto tempo e quanto custa. */
export function LegsBlock({ frame }: { frame: TripFrame }) {
  const t = useT();
  const tx = t.logistics;
  const tf = t.frame;
  return (
    <Block title={tf.lines.legs}>
      <ol className="flex flex-col">
        {frame.legs.map((l, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-2.5 text-[15px] last:border-b-0">
            <span className="min-w-0 wrap-anywhere">
              {l.from} <span className="text-muted" aria-hidden="true">→</span>
              <span className="sr-only">{tx.to}</span> {l.to}
            </span>
            <span className="text-sm text-muted">
              {tx.mode[l.mode]}
              {l.durationMin ? ` · ${formatDuration(l.durationMin, { estimate: l.source !== "google" })}` : ""}
            </span>
            <span className="col-span-2 text-sm">
              {l.costPerPerson ? (
                <Price range={l.costPerPerson} currency={frame.currency} source={l.source} suffix={tf.perPerson} />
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
  );
}
