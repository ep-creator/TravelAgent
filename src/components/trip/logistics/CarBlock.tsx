import type { TripFrame } from "@/lib/frame/schema";
import { useT } from "@/lib/i18n/client";
import { Block } from "./Block";
import type { RunOp } from "./LodgingControls";
import { Price } from "./Price";

/** Em quais bases há carro, com o preço por dia. `canToggle`: quem edita e dirige liga e desliga. */
export function CarBlock({ frame, canToggle, locked, run }: { frame: TripFrame; canToggle: boolean; locked: boolean; run: RunOp }) {
  const t = useT();
  const tx = t.logistics;
  const tf = t.frame;
  return (
    <Block title={tf.car}>
      <ul className="flex flex-col gap-1.5 text-[15px]">
        {frame.bases.map((b) => {
          const c = frame.car.perBase[b.id];
          const use = c?.use ?? false;
          return (
            <li key={b.id} className="flex items-start justify-between gap-3 text-ink-2">
              <span className="min-w-0">
                <span className="text-ink">{b.name}:</span> {use ? tf.withCar : tf.noCar}
                {use && (
                  <>
                    {" · "}
                    <Price range={frame.estimates.carPerDay} currency={frame.currency} source="estimate" suffix={tx.perDay} />
                  </>
                )}
                {c?.why ? <span className="text-muted"> · {c.why}</span> : null}
              </span>
              {canToggle && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={use}
                  aria-label={tx.car(b.name)}
                  disabled={locked}
                  onClick={() => void run({ kind: "setCar", base: b.id, use: !use }, use ? tx.done.carOff(b.name) : tx.done.carOn(b.name))}
                  className={`btn-press relative h-6 w-10 flex-none rounded-full transition-colors disabled:opacity-50 print:hidden ${use ? "bg-ink" : "bg-line-strong"}`}
                >
                  <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-bg shadow-sm transition-[left] ${use ? "left-[18px]" : "left-0.5"}`} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Block>
  );
}
