import type { Base } from "@/lib/frame/schema";
import { useT } from "@/lib/i18n/client";
import { nightLimits, nightShifts, nightShiftsText } from "@/lib/trip/rules/night-limits";
import type { RunOp } from "./LodgingControls";

const stepCls =
  "btn-press grid h-8 w-8 flex-none place-items-center rounded-full border border-line-strong text-base leading-none text-ink hover:border-ink hover:bg-soft disabled:opacity-40 disabled:hover:border-line-strong disabled:hover:bg-transparent";

/** Mais ou menos noites numa base; a noite sai de outra ou vai para ela. Sem folga em nenhum sentido, não aparece. */
export function NightsControl({ bases, base: b, locked, pending, run }: { bases: Base[]; base: Base; locked: boolean; pending: string | null; run: RunOp }) {
  const t = useT();
  const tx = t.logistics;
  const limits = nightLimits(bases, b.id);
  if (!limits.less && !limits.more) return null;
  const key = `nights:${b.id}`;
  const setNights = (nights: number) =>
    void run(
      { kind: "setNights", base: b.id, nights },
      // o aviso diz também de qual base saiu (ou para qual foi) a noite
      (next) => tx.done.nights(b.name, t.frame.nights(nights), nightShiftsText(nightShifts(bases, next.frame?.bases ?? [], b.id))),
      { long: true, key },
    );
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 print:hidden">
      <span className="text-sm text-muted">{tx.nights}</span>
      <button type="button" disabled={locked || !limits.less} onClick={() => setNights(b.nights - 1)} aria-label={tx.fewerNights(b.name)} title={tx.nightsHint} className={stepCls}>
        −
      </button>
      <span className="min-w-5 text-center text-sm tabular-nums">{b.nights}</span>
      <button type="button" disabled={locked || !limits.more} onClick={() => setNights(b.nights + 1)} aria-label={tx.moreNights(b.name)} title={tx.nightsHint} className={stepCls}>
        +
      </button>
      {pending === key && <span className="text-xs text-muted">{tx.working}</span>}
    </div>
  );
}
