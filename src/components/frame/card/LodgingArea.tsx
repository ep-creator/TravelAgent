import { frameMessagesFor } from "@/lib/frame/client";
import { areaPeek, stayPeek } from "@/lib/frame/map";
import type { Base, StayArea } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { Choice } from "./Choice";
import { LodgingStay } from "./LodgingStay";
import { peekProps, type OnPeek } from "./peek-props";

/** Um bairro sugerido: o nome, o motivo, a escolha e os hotéis dele. */
export function LodgingArea({
  base,
  area,
  chosen,
  currency,
  active,
  onSend,
  onPeek,
}: {
  base: Base;
  area: StayArea;
  chosen: boolean;
  currency: string;
  active: boolean;
  onSend: (text: string) => void;
  onPeek: OnPeek;
}) {
  const messages = frameMessagesFor(useLocale());
  const tx = useT().frame;
  return (
    <li data-area-block className={`rounded-xl px-3.5 py-3 ${chosen ? "bg-soft" : "border border-line"}`}>
      <div className="flex items-start justify-between gap-3" {...peekProps(areaPeek(base, area), onPeek)}>
        <div className="min-w-0">
          <p className="font-serif text-[19px] leading-tight">{area.name}</p>
          <p className="mt-0.5 text-sm text-ink-2">{area.why}</p>
        </div>
        <Choice chosen={chosen} chosenLabel={tx.areaChosen} label={tx.stayHere} active={active} onChoose={() => onSend(messages.chooseArea(base, area))} />
      </div>
      {area.stays.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-2.5 border-t border-line pt-2.5">
          {area.stays.map((s, i) => (
            <LodgingStay
              key={`${s.name}-${i}`}
              stay={s}
              chosen={chosen && base.chosenStay === i}
              currency={currency}
              active={active}
              onChoose={() => onSend(messages.chooseStay(base, area, s))}
              peek={stayPeek(base, area, s)}
              onPeek={onPeek}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
