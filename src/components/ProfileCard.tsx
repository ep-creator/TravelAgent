"use client";

import { useId } from "react";
import type { TripFrame } from "@/lib/frame/schema";
import type { TravelerProfile } from "@/lib/profile";
import { frameSummary, profileRows } from "@/lib/profile-rows";
import { effectiveRules, ruleText } from "@/lib/trip/rules/traveler-rules";
import { useLocale, useT } from "@/lib/i18n/client";

/**
 * O caderno da viagem: o que a agente já sabe. Cada informação nova entra com um "carimbo"
 * (a animação roda quando o valor muda, porque a chave do elemento é o próprio valor).
 */
export function ProfileCard({ profile, frame }: { profile: TravelerProfile; frame?: TripFrame | null }) {
  const titleId = useId();
  const frameId = useId();
  const rulesId = useId();
  const locale = useLocale();
  const tx = useT().notebook;
  const summary = frame ? frameSummary(frame, profile, locale) : null;
  const rows = profileRows(profile, locale, frame?.currency);
  const rules = effectiveRules(profile, frame ?? undefined);
  const known = rows.filter((r) => r.value).length;
  return (
    <section aria-labelledby={titleId} className="notebook rounded-2xl border border-line-strong bg-surface px-6 pb-5 pt-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id={titleId} className="font-serif text-[26px] leading-none">
          {tx.title}
        </h2>
        <p className="text-xs tabular-nums text-muted" aria-live="polite">
          {tx.count(known, rows.length)}
        </p>
      </div>
      <dl className="grid grid-cols-[92px_1fr] gap-x-3 gap-y-2.5 text-sm leading-snug">
        {rows.map((r) => (
          <div key={r.key} className="contents">
            <dt className="pt-0.5 text-muted">{r.label}</dt>
            <dd className="min-w-0">
              {r.value ? (
                <span key={r.value} className="stamp font-serif text-[17px] text-ink">
                  {r.value}
                  {profile.inferred.includes(r.key) && <em className="ml-1.5 font-sans text-xs text-muted">{tx.inferred}</em>}
                </span>
              ) : (
                <span className="blank">
                  <span className="sr-only">{tx.unknown}</span>
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {rules.length > 0 && (
        <section aria-labelledby={rulesId} className="mt-4 border-t border-line pt-4">
          <h3 id={rulesId} className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            {tx.rules}
          </h3>
          <ul className="flex flex-col gap-1.5 text-sm leading-snug">
            {rules.map((r) => (
              <li key={r.id}>
                <span key={ruleText(r, locale)} className="stamp text-ink">
                  {ruleText(r, locale)}
                </span>
                {r.auto && <em className="ml-1.5 text-xs text-muted">{tx.ruleAuto}</em>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {summary && (
        <section aria-labelledby={frameId} className="mt-4 border-t border-line pt-4">
          <div className="mb-2.5 flex items-baseline justify-between gap-3">
            <h3 id={frameId} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
              {tx.frame}
            </h3>
            <span
              key={summary.status}
              className={`stamp rounded-full px-2.5 py-0.5 text-xs font-semibold ${summary.approved ? "bg-accent text-bg" : "border border-line-strong text-ink-2"}`}
            >
              {summary.status}
            </span>
          </div>
          <ol className="flex flex-col gap-2 text-sm leading-snug">
            {summary.bases.map((b, i) => (
              <li key={b.id} className="grid grid-cols-[18px_1fr] gap-x-2">
                <span className="pt-0.5 text-right text-xs tabular-nums text-muted">{i + 1}</span>
                <div className="min-w-0">
                  <p>
                    <span key={b.name} className="stamp font-serif text-[17px] text-ink">
                      {b.name}
                    </span>
                    <span className="text-muted"> · {b.nights}</span>
                  </p>
                  <p key={b.stay} className="stamp text-ink-2">
                    {b.stay}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-3 flex items-baseline justify-between gap-3 text-sm">
            <span className="text-muted">{tx.partialTotal}</span>
            <span key={summary.total} className="stamp font-serif text-[17px] tabular-nums text-ink">
              {summary.total}
            </span>
          </p>
        </section>
      )}
    </section>
  );
}
