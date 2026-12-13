import { useMemo } from "react";
import { useLocale, useT } from "@/lib/i18n/client";
import { effectiveRules, ruleText } from "@/lib/trip/rules/traveler-rules";
import type { Trip } from "@/lib/trip/schema";
import { AddRuleForm } from "./AddRuleForm";
import { Block } from "./Block";
import { FactsList } from "./FactsList";
import type { RunOp } from "./LodgingControls";

/** As regras do viajante (escritas e automáticas) e, para quem edita, a regra nova e os fatos. Só leitura e sem regra, não aparece. */
export function RulesBlock({ trip, editable, locked, run }: { trip: Trip; editable: boolean; locked: boolean; run: RunOp }) {
  const locale = useLocale();
  const tr = useT().rules;
  const rules = useMemo(() => effectiveRules(trip.profile, trip.frame), [trip.profile, trip.frame]);
  if (rules.length === 0 && !editable) return null;
  return (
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
      {editable && <AddRuleForm locked={locked} run={run} />}
      {/* fatos (passaporte, saúde…): só para quem edita; nunca na leitura, no link compartilhado nem na impressão */}
      {editable && <FactsList facts={trip.profile.facts ?? []} locked={locked} run={run} />}
    </Block>
  );
}
