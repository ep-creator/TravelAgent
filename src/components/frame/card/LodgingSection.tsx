import { useId } from "react";
import type { TripFrame } from "@/lib/frame/schema";
import { useT } from "@/lib/i18n/client";
import { CardSection } from "./CardSection";
import { LodgingArea } from "./LodgingArea";
import type { OnPeek } from "./peek-props";

/**
 * A hospedagem do esqueleto: uma aba por cidade e, na aberta, os bairros sugeridos com os hotéis.
 * A aba aberta fica no cartão (`tab`): ela sobrevive quando o cartão vira versão anterior e recolhe.
 */
export function LodgingSection({
  frame,
  tab,
  onTab,
  active,
  onSend,
  onPeek,
}: {
  frame: TripFrame;
  tab: number;
  onTab: (index: number) => void;
  active: boolean;
  onSend: (text: string) => void;
  onPeek: OnPeek;
}) {
  const tabsId = useId();
  const tx = useT().frame;
  const open = Math.min(tab, frame.bases.length - 1);
  const base = frame.bases[open];
  const tabbed = frame.bases.length > 1;
  return (
    <CardSection title={tx.lodging}>
      {tabbed && (
        <div role="tablist" aria-label={tx.bases} className="mb-3 flex flex-wrap gap-1.5">
          {frame.bases.map((b, i) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              id={`${tabsId}-tab-${i}`}
              aria-selected={i === open}
              aria-controls={`${tabsId}-panel`}
              onClick={() => onTab(i)}
              className={`btn-press min-h-9 rounded-full px-3.5 text-[13px] ${i === open ? "bg-ink text-bg" : "border border-line-strong text-ink-2 hover:border-ink"}`}
            >
              {b.name}
            </button>
          ))}
        </div>
      )}
      {base && (
        <div role={tabbed ? "tabpanel" : undefined} id={`${tabsId}-panel`} aria-labelledby={tabbed ? `${tabsId}-tab-${open}` : undefined}>
          {base.areas.length === 0 && <p className="text-sm text-muted">{tx.noAreas(base.name)}</p>}
          <ul className="flex flex-col gap-4">
            {base.areas.map((area, i) => (
              <LodgingArea key={area.name} base={base} area={area} chosen={i === base.chosenArea} currency={frame.currency} active={active} onSend={onSend} onPeek={onPeek} />
            ))}
          </ul>
        </div>
      )}
    </CardSection>
  );
}
