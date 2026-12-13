import { frameBudget } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import type { TravelerProfile } from "@/lib/profile";
import { formatRange } from "@/lib/trip/budget";
import { perPerson, type Range } from "@/lib/trip/range";
import { Price } from "../../trip/logistics/Price";
import { CardSection } from "./CardSection";

/** O orçamento parcial: uma linha por custo, o total, a parte de cada pessoa e a comparação com o orçamento do perfil. */
export function BudgetSection({ frame, profile }: { frame: TripFrame; profile: TravelerProfile }) {
  const locale = useLocale();
  const tx = useT().frame;
  const budget = frameBudget(frame, profile);
  const vs = budget.vsBudget;
  const people = frame.people.adults + frame.people.children;
  const fmt = (r: Range) => formatRange(r, frame.currency, locale);
  return (
    <CardSection title={tx.partialBudget}>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
        {budget.lines.map((l) => (
          <div key={l.key} className="contents">
            <dt className="text-ink-2">{tx.lines[l.key]}</dt>
            <dd className="text-right">
              <Price range={l.range} currency={frame.currency} source={l.source} fetchedAt={l.key === "flights" ? frame.flights.fetchedAt : undefined} />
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
            <dd className="text-right tabular-nums">~{fmt(perPerson(budget.total, people))}</dd>
          </div>
        )}
      </dl>
      {budget.missing?.includes("flights") && <p className="mt-2 text-sm text-muted">{tx.flightMissing}</p>}
      {vs && (
        <p className={`mt-2 text-sm ${vs.status === "over" ? "text-ink" : "text-ink-2"}`}>
          {vs.status === "over" ? tx.overBudget(fmt(vs.diff)) : vs.status === "under" ? tx.underBudget(fmt(vs.diff)) : tx.withinBudget}
        </p>
      )}
    </CardSection>
  );
}
